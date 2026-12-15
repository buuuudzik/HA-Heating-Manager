import {t,language} from './locale.js'

export function setupDemand({get,request,update}) {
  const form = get('demand-form'), list = get('demand-list'), rows = get('demand-inputs')
  const field = name => form.elements.namedItem(name)
  const message = text => { get('demand-message').textContent = text }
  let state, editing, revision, visible = false, busy = false, signature, timer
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
        ['sources',/^(binary_sensor|sensor|button|input_button|event|switch|input_boolean)\./],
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
    for (const [mode,label] of [['on','ON → start'],['both','ON → start, OFF → stop'],['update','Każda aktualizacja → start']]) {
      behavior.add(new Option(t(label),mode))
    }
    behavior.value = input.mode ?? 'on'
    source.onchange = () => {
      if (/^(button|input_button|event)\./.test(source.value)) behavior.value = 'update'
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
    finally { busy = false; get('demand-save').disabled = false }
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
      inputs:[...rows.children].map(row => ({entity:row.querySelector('input').value.trim(),mode:row.querySelector('select').value})),
      ...(value('temperature') ? {temperature:value('temperature'),limit:Number(value('limit'))} : {}),
    }
    const next = editing ? state.heaters.map(h => h.output === editing ? heater : h) : [...state.heaters,heater]
    void commit(next,revision)
  }

  function countdown() {
    for (const el of list.querySelectorAll('time')) {
      const left = Math.max(0,Math.ceil((Number(el.dataset.until)-Date.now())/1000))
      el.textContent = Math.floor(left/60)+':'+String(left%60).padStart(2,'0')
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
      if (h.until) {
        const clock = element('time','')
        clock.dataset.until = h.until
        title.append(' ',clock)
      }
      item.append(title,element('small',h.output+' · '+(h.actual ?? '—')+' · '+h.minutes+' min'))
      if (h.temperature) item.append(element('small',h.temperature+' · '+(h.reading ?? '—')+' / '+h.limit+' '+(h.unit ?? '')))
      for (const signal of h.signals ?? []) {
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
      change.onclick = () => edit(h)
      const toggle = element('button',t(h.enabled ? 'Dezaktywuj' : 'Aktywuj'))
      toggle.onclick = () => {
        if (!form.hidden && !confirm(t('Porzucić niezapisane zmiany?'))) return
        void commit(state.heaters.map(row => row.output === h.output ? {...row,enabled:!h.enabled} : row),state.revision)
      }
      actions.append(change,toggle)
      item.append(actions)
      list.append(item)
    }
    countdown()
  }

  return (active,snapshot) => {
    if (!active || !snapshot) {
      clearInterval(timer)
      visible = false
      return
    }
    state = snapshot
    if (!visible) {
      visible = true
      void loadChoices()
      timer = setInterval(countdown,1000)
      if (!state.heaters.length && form.hidden) edit()
    }
    draw()
  }
}
