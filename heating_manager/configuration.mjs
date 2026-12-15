import {validateHeaters} from './demand.mjs'

export const modes = ['off', 'schedule', 'vacation', 'cozy']
export const days = ['mon','tue','wed','thu','fri','sat','sun']
export const fields = ['schedule','zoneSettings','suggestionSettings']
export const defaults = {
  format: 1, heaters:[], widgetsAdminOnly:false, automation: {schedule:false, calibration:false}, mode:'off', zones:[],
  scheduleTemplates: [], calibration: {zones:[], settings:{
    intervalMinutes:15, retryIntervalSeconds:60, maxAttempts:10, minOffset:-20, maxOffset:20, logging:false,
  }},
}
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const entity = (value, domain) => typeof value === 'string' && new RegExp('^'+domain+'\\.[a-z0-9_]+$').test(value)
const readingEntity = value => entity(value,'(?:sensor|input_number)')
const finiteFields = (value, keys) => object(value) && keys.every(key => Number.isFinite(value[key]))
const temperatures = ['vacationTemperature','cozyMinimumTemperature','cozyBoost']
const groupings = ['individual','weekdays','weekend','weekdays_weekend','week']
const validKey = key => typeof key === 'string' && /^[a-z0-9_]+$/.test(key) && !Object.hasOwn(Object.prototype,key)
const unique = values => new Set(values).size === values.length

export function validateData(data) {
  if (!object(data)) throw new Error('Dane ogrzewania muszą być obiektem.')
  if (data.schedule !== undefined && (!object(data.schedule) ||
    !Object.entries(data.schedule).every(([key, week]) => validKey(key) && object(week) &&
      Object.entries(week).every(([day, slots]) => days.includes(day) &&
        Array.isArray(slots) && slots.length === 96 && slots.every(Number.isFinite))))) {
    throw new Error('Każdy zapisany dzień harmonogramu musi mieć 96 poprawnych temperatur.')
  }
  if (data.zoneSettings !== undefined && (!object(data.zoneSettings) ||
    !Object.entries(data.zoneSettings).every(([key, value]) => validKey(key) && object(value) &&
      temperatures.every(field => value[field] === undefined || Number.isFinite(value[field])) &&
      (value.scheduleGrouping === undefined || groupings.includes(value.scheduleGrouping))))) {
    throw new Error('Nieprawidłowe ustawienia stref.')
  }
  if (data.suggestionSettings !== undefined && (!object(data.suggestionSettings) ||
    !['suggestOn','suggestOff'].every(key => {
      const value = data.suggestionSettings[key]
      return value === undefined || (object(value) &&
        (value.enabled === undefined || typeof value.enabled === 'boolean') &&
        (value.outdoorTemperatureThreshold === undefined || Number.isFinite(value.outdoorTemperatureThreshold)))
    }))) throw new Error('Nieprawidłowe ustawienia sugestii.')
  return Object.fromEntries(fields.filter(key => data[key] !== undefined).map(key => [key,data[key]]))
}

export function parseBackup(value) {
  if (!object(value) || value.format !== 1) throw new Error('Oczekiwano kopii Heating Manager w formacie 1.')
  const {zones, outdoorTemperature, migration} = value
  const settings = {...defaults.calibration.settings,...value.calibration?.settings}
  const calibrationZones = value.calibration?.zones ?? []
  if (!Array.isArray(zones) || !zones.every(zone => object(zone) && validKey(zone.key) &&
    typeof zone.name === 'string' && zone.name.trim() && entity(zone.climate,'climate') &&
    (zone.temperatureSensor === undefined || readingEntity(zone.temperatureSensor)) &&
    (zone.valveSensor === undefined || (readingEntity(zone.valveSensor?.entity) &&
      ['position','heating_demand'].includes(zone.valveSensor.kind))) &&
    finiteFields(zone.settings,temperatures)) ||
    !unique(zones.map(zone => zone.key)) || !unique(zones.map(zone => zone.climate))) {
    throw new Error('Sprawdź klucze, encje i ustawienia temperatury stref.')
  }
  if (outdoorTemperature !== undefined && !readingEntity(outdoorTemperature)) throw new Error('Nieprawidłowy czujnik zewnętrzny.')
  if (!Array.isArray(calibrationZones) || !calibrationZones.every(zone =>
    typeof zone?.name === 'string' && entity(zone.entityId,'climate') &&
    readingEntity(zone.remoteTempEntityId) && entity(zone.calibrationEntityId,'number') &&
    (zone.enabled === undefined || typeof zone.enabled === 'boolean') &&
    (zone.zoneKey == null || validKey(zone.zoneKey))) ||
    !unique(calibrationZones.map(zone => zone.calibrationEntityId))) throw new Error('Nieprawidłowe strefy kalibracji.')
  if (!finiteFields(settings,['intervalMinutes','retryIntervalSeconds','maxAttempts','minOffset','maxOffset']) ||
    settings.intervalMinutes <= 0 || settings.retryIntervalSeconds <= 0 || !Number.isInteger(settings.maxAttempts) ||
    settings.maxAttempts < 1 || settings.minOffset > settings.maxOffset || typeof settings.logging !== 'boolean') {
    throw new Error('Nieprawidłowe ustawienia kalibracji.')
  }
  if (migration !== undefined && (!entity(migration?.modeEntity,'input_select') ||
    !entity(migration?.scheduleEntity,'input_boolean'))) throw new Error('Nieprawidłowe encje migracji.')
  const scheduleTemplates = value.scheduleTemplates ?? []
  if (!Array.isArray(scheduleTemplates) || !scheduleTemplates.every(template =>
    typeof template?.id === 'string' && typeof template.name === 'string' &&
    typeof template.description === 'string' && object(template.rooms) &&
    Object.values(template.rooms).every(room => ['weekdays','weekend'].every(day =>
      Array.isArray(room?.[day]) && room[day].every(point => typeof point?.from === 'string' &&
        /^(?:[01][0-9]|2[0-3]):(?:00|15|30|45)$/.test(point.from) && Number.isFinite(point.temperature)))))) {
    throw new Error('Nieprawidłowe szablony harmonogramu.')
  }
  const mode = value.mode ?? 'off'
  if (!modes.includes(mode)) throw new Error('Nieznany tryb ogrzewania.')
  if (value.automation !== undefined && (!object(value.automation) ||
    !['schedule','calibration'].every(key => typeof value.automation[key] === 'boolean'))) {
    throw new Error('Nieprawidłowe przełączniki automatyki.')
  }
  return {...defaults, heaters:validateHeaters(value.heaters ?? []), widgetsAdminOnly:value.widgetsAdminOnly === true, zones, outdoorTemperature, migration, mode, scheduleTemplates,
    automation:{...defaults.automation,...value.automation}, calibration:{zones:calibrationZones,settings},
    ...validateData(value)}
}
