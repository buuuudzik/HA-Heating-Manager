import {t, localized, language} from './locale.js'
const stateLabels = localized(() => ({unavailable:t('Niedostępna'),unknown:t('Nieznany'),off:t('Wyłączona'),heat:t('Tryb grzania'),idle:t('Oczekiwanie')}))

export function entityFields({get,request,ids}) {
  let catalog = new Map(), pending, lastLoad = 0

  const reading = entity => entity.state === undefined ? t('Stan niedostępny')
    : stateLabels()[entity.state] ?? [entity.state,entity.unit].filter(Boolean).join(' ')

  function description(entity) {
    const details = [entity.name,reading(entity)]
    if (entity.id.startsWith('climate.')) {
      if (Number.isFinite(entity.currentTemperature)) details.push(t('odczyt ')+[entity.currentTemperature,entity.temperatureUnit].filter(Boolean).join(' '))
      if (Number.isFinite(entity.setpoint)) details.push(t('nastawa ')+[entity.setpoint,entity.temperatureUnit].filter(Boolean).join(' '))
    }
    return details.join(' · ')
  }

  function updateField(input) {
    const status = get(input.id+'-state')
    const entity = catalog.get(input.value.trim())
    status.textContent = entity ? description(entity)
      : input.value.trim() ? t('Brak bieżącego odczytu tej encji.') : ''
    status.hidden = !status.textContent
  }

  for (const id of ids) {
    for (const input of document.querySelectorAll('input[list="'+id+'"]')) {
      const status = document.createElement('span')
      status.id = input.id+'-state'
      status.className = 'entity-state'
      status.hidden = true
      input.closest('.field').append(status)
      input.setAttribute('aria-describedby',input.getAttribute('aria-describedby')+' '+status.id)
      input.addEventListener('input',() => updateField(input))
    }
  }

  function paint() {
    const readings = ({id}) => /^(sensor|input_number)\./.test(id)
    const lists = {
      'climate-entities':[({id}) => id.startsWith('climate.')],
      'temperature-entities':[readings,({id,unit,deviceClass}) =>
        Number(deviceClass === 'temperature' || ['°C','°F'].includes(unit) || /temp/i.test(id))],
      'valve-entities':[readings,({id,unit}) => Number(unit === '%' || /valve|position|demand/.test(id))],
      'calibration-entities':[({id}) => id.startsWith('number.'),({id}) => Number(/calibr|offset/.test(id))],
    }
    for (const id of ids) {
      const [filter,score = () => 0] = lists[id]
      const choices = [...catalog.values()].filter(filter).sort((a,b) => score(b)-score(a) || a.name.localeCompare(b.name,language))
      const options = choices.map(entity => [entity.id,description(entity)])
      const list = get(id)
      const signature = JSON.stringify(options)
      if (list.signature !== signature) {
        list.replaceChildren(...options.map(([value,label]) => {
          const option = document.createElement('option')
          option.value = value
          option.label = label
          return option
        }))
        list.signature = signature
      }
      for (const input of document.querySelectorAll('input[list="'+id+'"]')) updateField(input)
    }
  }

  function refresh(force = false) {
    if (pending) return pending
    if (!force && Date.now()-lastLoad < 10000) return Promise.resolve()
    pending = request('entities').then(entities => {
      catalog = new Map(entities.map(entity => [entity.id,entity]))
      lastLoad = Date.now()
      paint()
    }).finally(() => {pending = null})
    return pending
  }

  return {paint,refresh,add(entity) {catalog.set(entity.id,entity);paint()}}
}
