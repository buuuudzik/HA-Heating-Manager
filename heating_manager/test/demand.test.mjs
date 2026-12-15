import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createDemand,validateHeaters} from '../demand.mjs'
import {createRuntime} from '../runtime.mjs'
import {defaults,parseBackup} from '../configuration.mjs'

const towel = {name:'Towel',enabled:true,output:'switch.towel',minutes:10,temperature:'sensor.outside',limit:18,
  inputs:[{entity:'binary_sensor.motion',mode:'both'},{entity:'input_button.dry',mode:'update'}]}
function fixture(t, saved = {}) {
  let clock = Date.now(), connected = true, queue = Promise.resolve()
  const states = {'sensor.outside':{state:'10'},'switch.towel':{state:'off'}}
  const commands = [], heaters = [structuredClone(towel)]
  const ha = {request:async (path,body) => {
    if (!body) return states[path.slice(7)]
    commands.push(path)
    states[body.entity_id] = {state:path.endsWith('_on')?'on':'off'}
  }}
  const demand = createDemand({ha,saved,states:()=>states,now:()=>clock,connected:()=>connected,heaters:()=>heaters,
    save:async()=>{},publish:()=>{},enqueue:task=>{queue=queue.then(task)}})
  t.after(()=>demand.stop())
  demand.reset()
  return {commands,heaters,states,demand,ha,now:()=>clock,advance:ms=>{clock+=ms},connect:value=>{connected=value},
    status:()=>demand.view()[0],flush:async()=>{await new Promise(resolve=>setImmediate(resolve));await queue},
    async event(id,state) {
      states[id]={state,entity_id:id,last_reported:new Date(++clock).toISOString()}
      demand.event(id,states[id])
      await queue
    }}
}
test('signals across inputs restart a single deadline, OFF can cancel, ON-only ignores OFF',async t=>{
  const f=fixture(t)
  await f.event('binary_sensor.motion','on')
  assert.equal(f.status().until,f.now()+600000)
  f.advance(500000)
  await f.event('input_button.dry','press')
  assert.equal(f.status().until,f.now()+600000)
  f.advance(100001)
  f.demand.poll();await f.flush()
  assert.deepEqual(f.commands,['services/switch/turn_on'])
  await f.event('binary_sensor.motion','off')
  assert.equal(f.commands.at(-1),'services/switch/turn_off')
  f.heaters[0].inputs[0].mode='on'
  await f.event('binary_sensor.motion','on')
  await f.event('binary_sensor.motion','off')
  assert.ok(f.status().until)
  f.advance(600000)
  f.demand.poll();await f.flush()
  assert.equal(f.commands.at(-1),'services/switch/turn_off')
})
test('repeat reports and OFF in every-update mode restart, unavailable and duplicate reports do not',async t=>{
  const f=fixture(t)
  await f.event('input_button.dry','off')
  assert.equal(f.status().until,f.now()+600000)
  f.advance(5000)
  f.states['input_button.dry'].last_reported=new Date(f.now()).toISOString()
  f.demand.poll();await f.flush()
  const renewed=f.now()+600000
  assert.equal(f.status().until,renewed)
  f.advance(1000)
  f.demand.poll();await f.flush()
  await f.event('input_button.dry','unavailable')
  assert.equal(f.status().until,renewed)
})
test('cutoff is inclusive, missing sensor blocks, cooling alone does not resume',async t=>{
  const f=fixture(t)
  await f.event('binary_sensor.motion','on')
  await f.event('sensor.outside','18')
  assert.equal(f.commands.at(-1),'services/switch/turn_off')
  for (const value of ['18','19','unavailable','unknown','']) {
    await f.event('sensor.outside',value)
    await f.event('binary_sensor.motion','on')
    assert.equal(f.status().until,null)
  }
  await f.event('sensor.outside','17.9')
  assert.equal(f.commands.length,2)
  await f.event('input_button.dry','press')
  f.heaters[0].enabled=false
  await f.demand.configure()
  await f.event('input_button.dry','press')
  assert.deepEqual(f.commands.slice(2),['services/switch/turn_on','services/switch/turn_off'])
})
test('deleted relay is stopped on reconnect, errors retried until confirmed',async t=>{
  const f=fixture(t)
  await f.event('binary_sensor.motion','on')
  f.connect(false)
  f.heaters.pop()
  await f.demand.configure()
  f.connect(true)
  const request=f.ha.request
  f.ha.request=async()=>{throw Error('offline')}
  f.demand.reset();await f.flush()
  assert.equal(f.demand.stored()['switch.towel'],0)
  f.ha.request=request
  f.advance(5000);f.demand.poll();await f.flush()
  assert.equal(f.commands.at(-1),'services/switch/turn_off')
})
test('backups round trip, accept old files and reject loops, duplicate outputs and invalid durations',()=>{
  assert.deepEqual(parseBackup({format:1,zones:[]}).heaters,[])
  assert.deepEqual(parseBackup({...defaults,heaters:[towel]}).heaters,[towel])
  assert.throws(()=>validateHeaters([towel,towel]))
  for(const changes of [{minutes:0},{minutes:NaN},{limit:null},{inputs:[]},{output:'lock.door'},
    {inputs:[{entity:towel.output,mode:'update'}]}]) assert.throws(()=>validateHeaters([{...towel,...changes}]))
})
test('runtime responds with schedule off, keeps independent heaters and saves configuration',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'demand-'))
  const file=join(dir,'config.json')
  let handlers
  const calls=[]
  const ha={connect(cb){handlers=cb;return ()=>{}},async request(path,data){calls.push([path,data])}}
  let runtime=await createRuntime({ha,file})
  t.after(async()=>{await runtime.stop();await rm(dir,{recursive:true,force:true})})
  handlers.snapshot([{entity_id:'sensor.outside',state:'8'},{entity_id:'binary_sensor.motion',state:'on'}],'UTC')
  const heaters=[towel,{...towel,output:'input_boolean.second',minutes:5}]
  const result=await runtime.mutate('heaters',{heaters,revision:runtime.view().revision})
  assert.equal(calls.length,0)
  const activated=new Promise(resolve=>runtime.subscribe(view=>{if(view.heaterStatus.every(h=>h.until))resolve()}))
  handlers.event({event_type:'state_changed',data:{entity_id:'binary_sensor.motion',new_state:{state:'on'}}})
  await activated
  assert.deepEqual(calls.map(c=>c[0]),['services/switch/turn_on','services/input_boolean/turn_on'])
  await runtime.mutate('heaters',{revision:result.revision,heaters:[{...towel,enabled:false}]})
  assert.deepEqual(calls.slice(-2).map(c=>c[0]),['services/switch/turn_off','services/input_boolean/turn_off'])
  await runtime.stop()
  runtime=await createRuntime({ha,file})
  assert.equal(runtime.backup().heaters[0].enabled,false)
})
test('a later OFF wins over a delayed poll from another input',async t=>{
  const f=fixture(t)
  await f.event('binary_sensor.motion','on')
  f.advance(1000)
  f.states['input_button.dry']={entity_id:'input_button.dry',state:'press',last_reported:new Date(f.now()).toISOString()}
  await f.event('binary_sensor.motion','off')
  f.demand.poll();await f.flush()
  assert.equal(f.status().until,null)
  assert.equal(f.commands.at(-1),'services/switch/turn_off')
})
test('overdue persisted timers stop on reconnect without replaying old triggers',async t=>{
  const f=fixture(t,{'switch.towel':Date.now()-1})
  f.states['switch.towel']={state:'on'}
  f.states['binary_sensor.motion']={state:'on',entity_id:'binary_sensor.motion',last_reported:new Date(f.now()-60000).toISOString()}
  await f.flush()
  f.demand.poll();await f.flush()
  assert.deepEqual(f.commands,['services/switch/turn_off'])
})

test('RFBridge button with unknown state starts and restarts only on a new last_triggered',async t=>{
  const f=fixture(t)
  const id='button.rf_bridge'
  const button=(stamp, state='unknown')=>({
    entity_id:id,state,attributes:{last_triggered:new Date(stamp).toISOString()},
    last_updated:new Date(f.now()-2000).toISOString(),
  })
  const press=async (stamp,state)=>{
    f.states[id]=button(stamp,state)
    f.demand.event(id,f.states[id])
    await f.flush()
  }
  f.heaters[0].inputs=[{entity:id,mode:'update'}]
  f.heaters[0].minutes=30
  f.heaters[0].limit=15
  const old=f.now()-60000
  f.states[id]=button(old)
  await f.demand.configure()
  f.advance(1000)
  await press(old)
  assert.equal(f.commands.length,0)
  const first=f.now()
  await press(first)
  assert.deepEqual(f.commands,['services/switch/turn_on'])
  assert.equal(f.status().until,first+1800000)
  assert.equal(f.status().signals[0].result,'start')
  f.advance(12000)
  await press(first)
  assert.equal(f.status().until,first+1800000)
  await press(f.now())
  assert.equal(f.status().until,f.now()+1800000)
  assert.equal(f.status().signals[0].result,'restart')
  await f.event('sensor.outside','15')
  f.advance(1000)
  await press(f.now())
  assert.equal(f.status().signals[0].result,'warm')
  assert.equal(f.status().until,null)
  await f.event('sensor.outside','12')
  f.advance(1000)
  await press(f.now(),'unavailable')
  assert.equal(f.status().until,null)
  assert.deepEqual(f.commands,['services/switch/turn_on','services/switch/turn_off'])
})

test('RFBridge polling picks up missed presses, never replays a snapshot or a duplicate',async t=>{
  const f=fixture(t)
  const id='button.rf_bridge'
  f.heaters[0].inputs=[{entity:id,mode:'update'}]
  const set=()=>{f.states[id]={entity_id:id,state:'unknown',attributes:{last_triggered:new Date(f.now()).toISOString()}}}
  set()
  f.demand.reset()
  await f.flush()
  f.demand.poll();await f.flush()
  assert.equal(f.commands.length,0)
  f.advance(2000)
  set()
  f.demand.poll();await f.flush()
  const deadline=f.now()+600000
  assert.equal(f.status().until,deadline)
  f.advance(10000)
  f.demand.event(id,f.states[id])
  await f.flush()
  assert.equal(f.status().until,deadline)
  await f.event('switch.towel','off')
  f.demand.reset()
  await f.flush()
  f.demand.poll();await f.flush()
  assert.equal(f.status().until,null)
})

test('manual restart keeps the relay on, early stop permits the next signal',async t=>{
  const f=fixture(t)
  await f.flush()
  f.heaters[0].minutes=120
  await f.demand.control(towel.output,'restart')
  f.advance(90*60000)
  await f.demand.control(towel.output,'restart')
  assert.equal(f.status().until,f.now()+120*60000)
  assert.deepEqual(f.commands,['services/switch/turn_on'])
  await f.demand.control(towel.output,'stop')
  assert.equal(f.status().until,null)
  assert.equal(f.heaters[0].enabled,true)
  assert.equal(f.commands.at(-1),'services/switch/turn_off')
  await f.event('binary_sensor.motion','on')
  assert.equal(f.commands.at(-1),'services/switch/turn_on')
})
test('manual controls enforce configured outputs and cutoff, offline stops survive reconnect',async t=>{
  const f=fixture(t)
  await f.flush()
  await assert.rejects(f.demand.control('switch.other','stop'))
  await assert.rejects(f.demand.control(towel.output,'other'))
  f.heaters[0].enabled=false
  await assert.rejects(f.demand.control(towel.output,'restart'))
  f.heaters[0].enabled=true
  await f.event('sensor.outside','18')
  await assert.rejects(f.demand.control(towel.output,'restart'))
  await f.event('sensor.outside','unknown')
  await assert.rejects(f.demand.control(towel.output,'restart'))
  assert.deepEqual(f.commands,[])
  await f.event('sensor.outside','10')
  await f.demand.control(towel.output,'restart')
  f.connect(false)
  await f.demand.control(towel.output,'stop')
  await assert.rejects(f.demand.control(towel.output,'restart'))
  assert.equal(f.demand.stored()[towel.output],0)
  f.connect(true)
  f.demand.reset();await f.flush()
  assert.equal(f.commands.at(-1),'services/switch/turn_off')
})

const humidity={entity:'sensor.humidity',mode:'threshold',high:80,low:60,maxMinutes:120}
async function bathroom(t) {
  const f=fixture(t)
  await f.flush()
  f.heaters[0].inputs.push(humidity)
  f.states[humidity.entity]={state:'70'}
  await f.demand.configure()
  return f
}
test('humidity starts strictly above 80 and stops strictly below 60, without extending on reports',async t=>{
  const f=await bathroom(t)
  for(const s of ['unknown','unavailable','80','bad']) await f.event(humidity.entity,s)
  assert.equal(f.commands.length,0)
  await f.event(humidity.entity,'80.1')
  const end=f.now()+7200000
  assert.equal(f.status().until,end)
  assert.equal(f.status().minutes,120)
  f.advance(310000)
  for(const s of ['90','80','70','60','unavailable']) {
    await f.event(humidity.entity,s)
    assert.equal(f.status().until,end)
  }
  await f.event(humidity.entity,'59.9')
  assert.equal(f.status().until,null)
  assert.deepEqual(f.commands,['services/switch/turn_on','services/switch/turn_off'])
  await f.event('input_button.dry','press')
  await f.event(humidity.entity,'44')
  assert.equal(f.status().minutes,10)
  assert.ok(f.status().until)
})
test('threshold caps automatic renewals and requires a low reading after timeout or early stop',async t=>{
  const f=await bathroom(t)
  await f.event(humidity.entity,'81')
  f.advance(7199000)
  await f.event('binary_sensor.motion','on')
  f.advance(1100)
  f.demand.poll();await f.flush()
  assert.equal(f.status().until,null)
  for(const s of ['85','70','90']) await f.event(humidity.entity,s)
  assert.equal(f.commands.length,2)
  await f.event(humidity.entity,'55')
  await f.event(humidity.entity,'82')
  assert.ok(f.status().until)
  await f.demand.control(towel.output,'stop')
  await f.event(humidity.entity,'89')
  assert.equal(f.status().until,null)
  assert.equal(f.status().signals.at(-1).threshold.waiting,true)
})
test('threshold cycle respects temperature lockout and catches low readings on reconnect',async t=>{
  const f=await bathroom(t)
  await f.event('sensor.outside','19')
  await f.event(humidity.entity,'83')
  assert.equal(f.commands.length,0)
  await f.event('sensor.outside','11')
  await f.event(humidity.entity,'55')
  await f.event(humidity.entity,'81')
  assert.ok(f.status().until)
  f.states[humidity.entity]={state:'50'}
  f.demand.reset();await f.flush()
  assert.equal(f.commands.at(-1),'services/switch/turn_off')
})
test('threshold input validates numeric sensor, ordered limits and maximum time',()=>{
  const check=input=>validateHeaters([{...towel,inputs:[input]}])
  check(humidity)
  for(const changes of [{high:60},{low:81},{high:null},{maxMinutes:0},{maxMinutes:1441},{entity:'button.test'}]) {
    assert.throws(()=>check({...humidity,...changes}))
  }
})
