import {t,language} from './locale.js'

export function setupDemand({get,request,update}) {
  const form = get('demand-form'), list = get('demand-list'), rows = get('demand-inputs')
  const field = name => form.elements.namedItem(name)
  const message = text => { get('demand-message').textContent = text }
  let state, editing, revision, visible = false, busy = false, signature
  const element = (tag,text) => {
    const node = document.createElement(tag)
    node.textContent = text
    return node
  }

  async function loadChoices() {
    try {
      const catalog = await request('entities')
      for (const [id,pattern] of [
        ['outputs',/^(switch|input_boolean)\./],
        ['sources',/^(binary_sensor|sensor|number|input_number|button|input_button|event|switch|input_boolean)\./],
        ['temperatures',/^(sensor|input_number)\./],
      ]) {
        get('demand-'+id).replaceChildren(...catalog.filter(item => pattern.test(item.id))
          .map(item => new Option([item.name,item.state,item.unit].filter(Boolean).join(' · '),item.id)))
      }
    } catch (error) { message(error.message) }
  }

  function addInput(input = {}) {
    const row = element('div','')
    row.className = 'demand-input'
    const source = document.createElement('input')
    source.setAttribute('list','demand-sources')
    source.required = true
    source.autocomplete = 'off'
    source.value = input.entity ?? ''
    source.placeholder = 'binary_sensor.presence'
    const behavior = document.createElement('select')
    for (const [mode,label] of [['on','ON → start'],['both','ON → start, OFF → stop'],['update','Każda aktualizacja → start'],['threshold','Próg z histerezą']]) {
      behavior.add(new Option(t(label),mode))
    }
    behavior.value = input.mode ?? 'on'
    source.onchange = () => {
      if (/^(button|input_button|event)\./.test(source.value)) { behavior.value = 'update'; behavior.onchange() }
    }
    for (const [title,control] of [['Encja wejściowa',source],['Reakcja',behavior]]) {
      const label = element('label',t(title))
      label.className = 'field'
      label.append(control)
      row.append(label)
    }
    const remove = element('button','×')
    remove.type = 'button'
    remove.setAttribute('aria-label',t('Usuń sygnał'))
    remove.onclick = () => {
      if (rows.childElementCount > 1) row.remove()
      else { source.value = ''; source.focus() }
    }
    row.append(remove)
    const limits = element('div','')
    limits.className = 'demand-limits'
    for (const [key,label,initial] of [['high','Włącz powyżej',80],['low','Wyłącz poniżej',60],['maxMinutes','Limit (min)',120]]) {
      const field = element('label',t(label))
      field.className = 'field'
      const number = document.createElement('input')
      number.type = 'number'
      number.name = key
      number.value = input[key] ?? initial
      number.required = true
      number.step = 'any'
      if (key === 'maxMinutes') Object.assign(number,{min:1,max:1440,step:1})
      field.append(number)
      limits.append(field)
    }
    limits.append(element('small',t('Progi w jednostce czujnika. Kolejne odczyty nie wydłużają limitu. Po zakończeniu wymagany jest spadek poniżej dolnego progu.')))
    behavior.onchange = () => {
      limits.hidden = behavior.value !== 'threshold'
      for (const number of limits.querySelectorAll('input')) number.disabled = limits.hidden
    }
    behavior.onchange()
    row.append(limits)
    rows.append(row)
  }

  function limitChanged() {
    field('limit').required = !!field('temperature').value.trim()
    field('limit').disabled = !field('limit').required
  }

  function edit(h) {
    editing = h?.output
    revision = state.revision
    form.reset()
    form.hidden = false
    get('demand-heading').textContent = t(h ? 'Edytuj grzejnik' : 'Nowy grzejnik')
    field('title').value = h?.name ?? ''
    field('enabled').checked = h?.enabled ?? true
    for (const key of ['output','minutes','temperature','limit']) field(key).value = h?.[key] ?? (key === 'minutes' ? 30 : '')
    limitChanged()
    get('demand-remove').hidden = !h
    rows.replaceChildren()
    for (const input of h?.inputs ?? [{}]) addInput(input)
    message('')
    field('title').focus()
  }

  async function commit(heaters,expected) {
    if (busy) return
    busy = true
    get('demand-save').disabled = true
    try {
      state = await update('heaters',{heaters,revision:expected})
      form.hidden = true
      draw()
      message(t('Zapisano ustawienia grzejników.'))
    } catch (error) { message(error.message) }
    finally { busy = false; get('demand-save').disabled = false; signature = undefined; draw() }
  }

  field('temperature').oninput = limitChanged
  get('demand-new').onclick = () => edit()
  get('demand-cancel').onclick = () => { form.hidden = true; message('') }
  get('demand-add').onclick = () => addInput()
  get('demand-remove').onclick = () => {
    if (confirm(t('Usunąć grzejnik i zatrzymać odliczanie?'))) {
      void commit(state.heaters.filter(h => h.output !== editing),revision)
    }
  }
  form.onsubmit = event => {
    event.preventDefault()
    const value = name => field(name).value.trim()
    const heater = {
      name:value('title'),output:value('output'),enabled:field('enabled').checked,minutes:Number(value('minutes')),
      inputs:[...rows.children].map(row => ({
        entity:row.querySelector('input').value.trim(),mode:row.querySelector('select').value,
        ...Object.fromEntries([...row.querySelectorAll('input[type=number]:enabled')].map(n => [n.name,n.valueAsNumber])),
      })),
      ...(value('temperature') ? {temperature:value('temperature'),limit:Number(value('limit'))} : {}),
    }
    const next = editing ? state.heaters.map(h => h.output === editing ? heater : h) : [...state.heaters,heater]
    void commit(next,revision)
  }

  async function control(output,action) {
    if (busy) return
    busy = true
    list.querySelectorAll('button').forEach(button => {button.disabled = true})
    message('')
    try {
      state = await update('heater-timer',{output,action,revision:state.revision})
      const status = state.heaterStatus.find(h => h.output === output)
      message(status.error || (action === 'restart' ? t('Odliczanie rozpoczęte od nowa.')
        : state.connected ? t('Zlecono wyłączenie grzejnika.') : t('Wyłączenie nastąpi po odzyskaniu połączenia.')))
    } catch (error) { message(error.message) }
    finally {
      busy = false
      signature = undefined
      draw()
    }
  }

  function draw() {
    const key = JSON.stringify([state.revision,state.heaterStatus,state.connected,language])
    if (signature === key) return
    signature = key
    list.replaceChildren()
    if (!state.heaters.length) list.append(element('p',t('Dodaj pierwszy grzejnik, np. do suszenia ręczników.')))
    for (const h of state.heaterStatus) {
      const item = element('article','')
      item.className = 'control-block'
      const status = !state.connected ? 'Brak połączenia z Home Assistant' : h.stopping ? 'Wyłączanie…'
        : h.blocked === 'disabled' ? 'Nieaktywny' : h.blocked === 'warm' ? 'Osiągnięty próg'
        : h.blocked === 'missing' ? 'Brak temperatury' : h.until ? 'Odliczanie' : 'Oczekiwanie'
      const badge = element('span',t(status))
      badge.className = 'pill'
      badge.dataset.active = String(!!h.until)
      const title = element('h3',h.name+' ')
      title.append(badge)
      item.append(title,element('small',h.output+' · '+(h.actual ?? '—')+' · '+h.minutes+' min'))
      if (h.until) {
        const bar = document.createElement('heating-manager-timer')
        bar.until = h.until
        bar.minutes = h.minutes
        item.append(bar)
      }
      if (h.temperature) item.append(element('small',h.temperature+' · '+(h.reading ?? '—')+' / '+h.limit+' '+(h.unit ?? '')))
      for (const signal of h.signals ?? []) {
        if (signal.threshold) {
          const {unit,high,low,minutes,waiting} = signal.threshold
          item.append(element('small',[signal.entity,(signal.state ?? '—')+(unit ?? ''),'↑ '+high+' / ↓ '+low,
            minutes+' min',waiting ? t('Oczekiwanie na spadek poniżej {{0}}',low) : ''].filter(Boolean).join(' · ')))
          continue
        }
        const outcomes = {
          start:'Uruchomiono odliczanie',restart:'Odliczanie od nowa',stop:'Zatrzymano odliczanie',
          warm:'Osiągnięty próg',missing:'Brak temperatury',disabled:'Nieaktywny',
          ignored:'Sygnał pominięty',invalid:'Stan niedostępny',
        }
        const stamp = signal.at ?? signal.trigger
        const time = stamp ? new Date(stamp).toLocaleString(language) : ''
        const label = signal.result ? t(outcomes[signal.result])
          : signal.trigger ? t('Ostatnie naciśnięcie w HA') : t('Oczekiwanie na sygnał')
        item.append(element('small',[signal.entity,signal.state ?? '—',time,label].filter(Boolean).join(' · ')))
      }
      if (h.error) item.append(element('p',h.error))
      const actions = element('div','')
      actions.className = 'actions'
      const change = element('button',t('Edytuj grzejnik'))
      change.onclick = () => edit(state.heaters.find(row => row.output === h.output))
      const toggle = element('button',t(h.enabled ? 'Dezaktywuj' : 'Aktywuj'))
      toggle.onclick = () => {
        if (!form.hidden && !confirm(t('Porzucić niezapisane zmiany?'))) return
        void commit(state.heaters.map(row => row.output === h.output ? {...row,enabled:!h.enabled} : row),state.revision)
      }
      const restart = element('button',t(h.until ? 'Odlicz od nowa' : 'Włącz na {{0}} min',h.minutes))
      restart.className = 'demand-restart'
      restart.disabled = busy || !state.connected || !!h.blocked || h.stopping
      restart.onclick = () => control(h.output,'restart')
      const stop = element('button',t('Wyłącz wcześniej'))
      stop.disabled = busy || h.stopping || (!h.until && h.actual !== 'on')
      stop.onclick = () => control(h.output,'stop')
      actions.append(restart,stop,change,toggle)
      item.append(actions)
      list.append(item)
    }
  }

  return (active,snapshot) => {
    if (!active || !snapshot) {
      visible = false
      return
    }
    state = snapshot
    if (!visible) {
      visible = true
      void loadChoices()
      if (!state.heaters.length && form.hidden) edit()
    }
    draw()
  }
}
