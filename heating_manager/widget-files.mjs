import {createHash,randomUUID} from 'node:crypto'
import {mkdir,readFile,rename,rm,stat,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const moduleName = 'heating-manager.js'
const resource = '/local/heating_manager/'+moduleName
const bundled = join(root,'web',moduleName)
const integrationFiles = ['__init__.py','manifest.json']

function paths(home) {
  return [
    {source:bundled,target:join(home,'www','heating_manager',moduleName)},
    ...integrationFiles.map(file => ({
      source:join(root,'custom_components','heating_manager',file),
      target:join(home,'custom_components','heating_manager',file),
    })),
  ]
}

export async function widgetStatus(home,probe) {
  const targets = await Promise.all(paths(home).map(async ({source,target}) => {
    const expected = await readFile(source)
    try {
      return {expected,status:(await readFile(target)).equals(expected) ? 'current' : 'outdated'}
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return {expected,status:'missing'}
    }
  }))
  const state = targets.every(file => file.status === 'current') ? 'current'
    : targets.every(file => file.status === 'missing') ? 'missing' : 'outdated'
  const version = createHash('sha256').update(targets[0].expected).digest('hex').slice(0,12)
  let coreState = 'unknown'
  if (state === 'current' && probe) {
    try {
      coreState = (await probe()).accessVersion === 2 ? 'current' : 'restart'
    } catch (error) {
      if (error.code === 'unknown_command') coreState = 'restart'
    }
  }
  return {state,coreState,resource:resource+'?v='+version}
}

export async function installWidgets(home,probe) {
  for (const {source,target} of paths(home).reverse()) {
    await mkdir(dirname(target),{recursive:true})
    const temporary = target+'.'+randomUUID()+'.tmp'
    try {
      await writeFile(temporary,await readFile(source),{flag:'wx'})
      await rename(temporary,target)
    } finally {
      await rm(temporary,{force:true})
    }
  }
  return widgetStatus(home,probe)
}


export async function refreshInstalledWidgets(home) {
  const installed = await Promise.all(paths(home).map(async ({target})=>{
    try {return (await stat(target)).isFile()}
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      return false
    }
  }))
  if (installed.some(Boolean)) await installWidgets(home)
}
