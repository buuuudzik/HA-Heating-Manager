import {randomUUID} from 'node:crypto'
import {lstat, open, readFile, rename, rm} from 'node:fs/promises'
import {isMap, parseDocument} from 'yaml'

const integration = 'heating_manager'
export const integrationEntry = '# Exposes Heating Manager schedule and calibration status to Home Assistant dashboard cards over WebSocket.\nheating_manager:'

function configurationDocument(source) {
  const document = parseDocument(source,{version:'1.1'})
  if (document.errors.length) throw new Error('Nie można odczytać składni configuration.yaml.')
  if (document.contents && (!isMap(document.contents) || document.contents.tag)) {
    throw new Error('configuration.yaml nie zawiera bezpośredniej mapy ustawień.')
  }
  return document
}

export async function integrationConfigStatus(path) {
  const source = await readFile(path,'utf8')
  return {configured:configurationDocument(source).has(integration)}
}

export async function enableIntegrationConfig(path) {
  const info = await lstat(path)
  if (!info.isFile()) throw new Error('configuration.yaml nie jest zwykłym plikiem.')
  const source = await readFile(path,'utf8')
  const document = configurationDocument(source)
  if (document.has(integration)) return {configured:true, changed:false}
  if (document.contents?.flow || document.contents?.items.some(({key}) => key?.source === '<<')) {
    throw new Error('Dodaj wpis ręcznie w configuration.yaml. Ten plik używa składni wymagającej ręcznej edycji.')
  }
  const end = source.search(/^\.\.\.[ \t]*(?:#.*)?\r?$/m)
  const before = end === -1 ? source : source.slice(0,end)
  const after = end === -1 ? '' : source.slice(end)
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const separator = !before || before === '\uFEFF' ? '' : before.endsWith(newline) ? newline : newline.repeat(2)
  const updated = before + separator + integrationEntry.replaceAll('\n',newline) + newline + after
  const updatedDocument = configurationDocument(updated)
  if (!updatedDocument.has(integration)) throw new Error('Nie można dodać wpisu na głównym poziomie configuration.yaml.')

  const temporary = path + '.heating-manager-' + randomUUID() + '.tmp'
  const file = await open(temporary,'wx',0o600)
  try {
    try {
      await file.writeFile(updated)
      const owner = await file.stat()
      if (owner.uid !== info.uid || owner.gid !== info.gid) await file.chown(info.uid,info.gid)
      await file.chmod(info.mode & 0o777)
      await file.sync()
    } finally { await file.close() }
    const current = await lstat(path)
    if (current.ino !== info.ino || !current.isFile() || await readFile(path,'utf8') !== source) {
      throw new Error('configuration.yaml zmienił się podczas zapisu. Spróbuj ponownie.')
    }
    await rename(temporary,path)
  } finally { await rm(temporary,{force:true}) }
  return {configured:true, changed:true}
}
