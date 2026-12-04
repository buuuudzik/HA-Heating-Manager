import {test} from 'node:test'
import assert from 'node:assert/strict'
import {homeAssistantLanguage,localized,localizedTemplate,resolveLanguage,t,useLanguage} from '../web/locale.js'

test('uses the Home Assistant user locale and defaults to English', () => {
  const language = homeAssistantLanguage({locale:{language:'pl-PL'},language:'en'})
  assert.equal(resolveLanguage('auto',language),'pl')
  assert.equal(resolveLanguage('auto','EN_gb'),'en')
  assert.equal(resolveLanguage('auto','es-ES'),'en')
  assert.equal(resolveLanguage('auto',undefined),'en')
  assert.equal(resolveLanguage('pl','en'),'pl')
  assert.equal(resolveLanguage('en','pl-PL'),'en')
})

test('translates placeholders and caches Lit templates without changing bindings', () => {
  const template = localizedTemplate((strings,...values) => ({strings,values}))
  const titles = localized(() => [t('Harmonogram')])
  const draw = value => template`<button title="Rozwiń kartę">Harmonogram ${value}</button>`
  try {
    useLanguage('en')
    const english = draw('Living room')
    assert.match(english.strings[0],/title="Expand card">Schedule /)
    assert.deepEqual(english.values,['Living room'])
    assert.equal(draw('Office').strings,english.strings)
    assert.equal(t('Temperatura od {{0}}','06:30'),'Temperature from 06:30')
    assert.equal(titles()[0],'Schedule')
    useLanguage('pl')
    const polish = draw('Biuro')
    assert.match(polish.strings[0],/title="Rozwiń kartę">Harmonogram /)
    assert.equal(t('Temperatura od {{0}}','06:30'),'Temperatura od 06:30')
    assert.equal(titles()[0],'Harmonogram')
  } finally {
    useLanguage('en')
  }
})
