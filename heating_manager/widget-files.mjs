import {createHash,randomUUID} from 'node:crypto'
import {mkdir,readFile,rename,rm,stat,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const moduleName = 'heating-manager.js'
const resource = '/local/heating_manager/'+moduleName
const bundled = join(root,'web',moduleName)
const integrationFiles = ['__init__.py','manifest.json']

const loader = `const response = await fetch(new URL('./version.json',import.meta.url),{cache:'no-store'})
if (!response.ok) throw new Error('Dashboard assets are unavailable')
const {version} = await response.json()
if (!/^[a-f0-9]{16}$/.test(version)) throw new Error('Invalid dashboard asset version')
await import(new URL('./card-' + version + '.js',import.meta.url).href)
`

function widgetDirectory(home) {
  return join(home,'www','heating_manager')
}

async function widgetFiles(home) {
  const bundle = await readFile(bundled)
  const version = createHash('sha256').update(bundle).digest('hex').slice(0,16)
  const directory = widgetDirectory(home)
  return [
    ...await Promise.all(integrationFiles.map(async file => ({
      expected:await readFile(join(root,'custom_components','heating_manager',file)),
      target:join(home,'custom_components','heating_manager',file),
    }))),
    {expected:bundle,target:join(directory,'card-'+version+'.js')},
    {expected:Buffer.from(JSON.stringify({version})),target:join(directory,'version.json')},
    {expected:Buffer.from(loader),target:join(directory,moduleName)},
  ]
}

export async function widgetStatus(home,probe) {
  const targets = await Promise.all((await widgetFiles(home)).map(async ({expected,target}) => {
    try {
      return {status:(await readFile(target)).equals(expected) ? 'current' : 'outdated'}
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return {status:'missing'}
    }
  }))
  const state = targets.every(file => file.status === 'current') ? 'current'
    : targets.every(file => file.status === 'missing') ? 'missing' : 'outdated'
  let coreState = 'unknown'
  if (state === 'current' && probe) {
    try {
      coreState = (await probe()).accessVersion === 2 ? 'current' : 'restart'
    } catch (error) {
      if (error.code === 'unknown_command') coreState = 'restart'
    }
  }
  return {state,coreState,resource}
}

export async function installWidgets(home,probe) {
  for (const {expected,target} of await widgetFiles(home)) {
    await mkdir(dirname(target),{recursive:true})
    const temporary = target+'.'+randomUUID()+'.tmp'
    try {
      await writeFile(temporary,expected,{flag:'wx'})
      await rename(temporary,target)
    } finally {
      await rm(temporary,{force:true})
    }
  }
  return widgetStatus(home,probe)
}


export async function refreshInstalledWidgets(home) {
  const installed = await Promise.all([join(widgetDirectory(home),moduleName),
    ...integrationFiles.map(file => join(home,'custom_components','heating_manager',file))].map(async target=>{
    try {return (await stat(target)).isFile()}
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      return false
    }
  }))
  if (installed.some(Boolean)) await installWidgets(home)
}
