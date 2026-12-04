import {HeatingCalibration,useEntityStates} from './core.mjs'

process.on('message',({id,settings,zones,states,entries,time,active}) => {
  try {
    useEntityStates(states)
    const memory = new Map(entries)
    const previous = new Map(memory)
    const commands = new HeatingCalibration({settings,zones},() => time,memory).onEvent({topic:'schedule_event'})
    if (!active) {
      for (const zone of zones) {
        const key = 'heatingCalibration.zone.'+zone.calibrationEntityId
        const observation = {...memory.get(key),status:'paused'}
        for (const field of ['lastSentAt','lastSentOffset','pendingAttempts','controlStatus','controlError']) {
          observation[field] = previous.get(key)?.[field]
        }
        memory.set(key,observation)
      }
    }
    process.send({id,entries:[...memory],commands:active ? commands : []})
  } catch (error) {
    process.send({id,error:error.message})
  }
})
