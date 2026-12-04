import {en} from './translations.js'

export const languages = {en:'English',pl:'Polski'}
const catalogs = {en,pl:{}}
const storageKey = 'heating-manager:language'
export let language = 'en'
export let preference = 'auto'
try {
  const saved = localStorage.getItem(storageKey)
  if (Object.hasOwn(languages,saved)) preference = saved
} catch {}

export function resolveLanguage(choice, homeAssistantLanguage) {
  if (Object.hasOwn(languages,choice)) return choice
  const code = typeof homeAssistantLanguage === 'string' ? homeAssistantLanguage.toLowerCase().split(/[-_]/)[0] : ''
  return Object.hasOwn(languages,code) ? code : 'en'
}

export function homeAssistantLanguage(hass) {
  return hass?.locale?.language || hass?.language
}

export function panelLanguage() {
  let detected
  try {
    if (window.parent !== window) {
      const parent = window.parent.document
      detected = homeAssistantLanguage(parent.querySelector('home-assistant')?.hass) || parent.documentElement.lang
    }
  } catch {}
  return resolveLanguage(preference,detected)
}

export function setPreference(value) {
  preference = Object.hasOwn(languages,value) ? value : 'auto'
  try {
    if (preference === 'auto') localStorage.removeItem(storageKey)
    else localStorage.setItem(storageKey,preference)
  } catch {}
}

export function useLanguage(value) {
  language = resolveLanguage('auto',value)
}

const key = value => value.trim().replace(/\s+/g,' ')

export function t(source,...values) {
  if (typeof source !== 'string') return source
  const messageKey = key(source)
  const translated = Object.hasOwn(catalogs[language],messageKey) ? catalogs[language][messageKey] : undefined
  const message = translated === undefined ? source : source.replace(source.trim(),translated)
  return values.length ? message.replace(/\{\{(\d+)\}\}/g,(match,index) =>
    Number(index) < values.length ? String(values[index]) : match) : message
}

const diagnosticPatterns = [
  [/^wyliczony offset (.+) nie miesci sie w zakresie lub kroku kalibracji$/, 'wyliczony offset {{0}} nie miesci sie w zakresie lub kroku kalibracji'],
  [/^brak potwierdzenia zmiany offsetu (.+) po (\d+) probach$/, 'brak potwierdzenia zmiany offsetu {{0}} po {{1}} probach'],
  [/^Pomocnik (.+) nie istnieje lub jest niedostępny$/, 'Pomocnik {{0}} nie istnieje lub jest niedostępny'],
]

export function diagnosticText(source) {
  if (typeof source !== 'string') return source
  for (const [pattern,message] of diagnosticPatterns) {
    const match = pattern.exec(source)
    if (match) return t(message,...match.slice(1))
  }
  return t(source)
}

export function localized(factory) {
  const cache = new Map()
  return () => {
    if (!cache.has(language)) cache.set(language,factory())
    return cache.get(language)
  }
}

const attributes = ['aria-label','title','placeholder']

// Keep references to authored static text so changing language does not replace DOM nodes or reset inputs.
export function staticTranslations(root) {
  const entries = []
  const walker = document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (node.parentElement?.closest('style,script,pre,textarea')) continue
    const source = node.data
    if (Object.hasOwn(en,key(source))) entries.push({source,read:() => node.data,write:value => {node.data = value}})
  }
  for (const element of root.querySelectorAll(attributes.map(name => '['+name+']').join(','))) {
    for (const name of attributes) {
      const source = element.getAttribute(name)
      if (source && Object.hasOwn(en,key(source))) entries.push({
        source,read:() => element.getAttribute(name),write:value => element.setAttribute(name,value),
      })
    }
  }
  return () => {
    for (const entry of entries) {
      const current = entry.read()
      if (current !== entry.source && current !== entry.last) continue
      entry.last = t(entry.source)
      entry.write(entry.last)
    }
  }
}

const entities = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}
function templateText(source) {
  const translated = t(source)
  return translated === source ? source : translated.replace(/[&<>"]/g,character => entities[character])
}

// Lit caches templates by their strings array. Each language needs its own stable strings array.
export function localizedTemplate(tag) {
  const cache = new WeakMap()
  return (strings,...values) => {
    if (language === 'pl') return tag(strings,...values)
    if (!cache.has(strings)) cache.set(strings,new Map())
    const versions = cache.get(strings)
    if (!versions.has(language)) {
      const translated = strings.map(part => part
        .replace(/((?:aria-label|title|placeholder)=")([^"]+)(")/g,(_,before,text,after) => before+templateText(text)+after)
        .replace(/>([^<>]+)(?=<|$)/g,(_,text) => '>'+templateText(text))
        .replace(/^([^<>]+)(?=<)/,(_,text) => templateText(text)))
      Object.defineProperty(translated,'raw',{value:translated.slice()})
      versions.set(language,translated)
    }
    return tag(versions.get(language),...values)
  }
}
