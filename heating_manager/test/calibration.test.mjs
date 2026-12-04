import {test} from 'node:test'
import assert from 'node:assert/strict'
import {HeatingCalibration,useEntityStates} from '../core.mjs'
import {defaults} from '../configuration.mjs'

const zone = {
  name:'Office',entityId:'climate.office',remoteTempEntityId:'sensor.office',
  calibrationEntityId:'number.office_calibration',
}
const event = {topic:'schedule_event'}
const at = Date.parse('2026-12-04T10:00:00Z')

function fixture(settings = {}) {
  let now = at
  const states = {
    [zone.entityId]:{state:'heat',attributes:{current_temperature:24}},
    [zone.remoteTempEntityId]:{state:'20.7'},
    [zone.calibrationEntityId]:{state:'1',attributes:{min:-20,max:20,step:1},
      last_changed:new Date(at-900000).toISOString()},
  }
  useEntityStates(states)
  const memory = new Map()
  const core = new HeatingCalibration({settings:{...defaults.calibration.settings,...settings},zones:[zone]},() => now,memory)
  return {
    states, advance: ms => {now += ms},
    run: () => core.onEvent(event),
    status: () => memory.get('heatingCalibration.zone.'+zone.calibrationEntityId),
  }
}

test('computes correction, waits for the retry window and stops after the limit', () => {
  const {run,advance,status} = fixture({maxAttempts:2})
  assert.equal(run()[0].payload.data.value,-3)
  assert.equal(status().rawTemp,23)
  assert.equal(status().pendingAttempts,1)
  advance(59999)
  assert.deepEqual(run(),[])
  advance(1)
  assert.equal(run()[0].payload.data.value,-3)
  assert.equal(status().pendingAttempts,2)
  advance(60000)
  assert.deepEqual(run(),[])
  assert.match(status().controlError,/2 probach/)
  assert.equal(status().status,'error')
})

test('an acknowledged correction resets attempts and reports the confirmed value', () => {
  const {run,advance,status,states} = fixture()
  run()
  advance(1000)
  states[zone.entityId].attributes.current_temperature = 20
  states[zone.calibrationEntityId].state = '-3'
  states[zone.calibrationEntityId].last_changed = new Date(at+1000).toISOString()
  assert.deepEqual(run(),[])
  assert.equal(status().status,'confirmed')
  assert.equal(status().pendingAttempts,0)
})

test('retains the health timeline through an unavailable thermostat and clears it when temperature changes', () => {
  const {run,advance,status,states} = fixture()
  states[zone.remoteTempEntityId].state = '24'
  run()
  advance(4*60*60*1000)
  run()
  assert.deepEqual(status().temperatureStalePeriods,['4h'])
  states[zone.entityId].state = 'unavailable'
  run()
  assert.equal(status().temperatureStatus,'unavailable')
  states[zone.entityId].state = 'heat'
  run()
  assert.equal(status().temperatureLastChangedAt,at)
  states[zone.entityId].attributes.current_temperature = 23.8
  run()
  assert.equal(status().temperatureStatus,'changing')
  assert.deepEqual(status().temperatureStalePeriods,[])
})

test('enforces the thermostat limits and rejects unavailable room readings', () => {
  const {run,status,states} = fixture()
  states[zone.calibrationEntityId].attributes.min = -2
  assert.deepEqual(run(),[])
  assert.equal(status().status,'out_of_range')
  states[zone.remoteTempEntityId].state = 'unknown'
  assert.deepEqual(run(),[])
  assert.equal(status().status,'invalid_data')
})
