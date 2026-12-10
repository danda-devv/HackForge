import { app, BrowserWindow, shell } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Store } from './db/store'
import { registerIpc } from './ipc'

let mainWindow: BrowserWindow | null = null

function resolveWasm(): string {
  const candidates = [
    join(process.resourcesPath ?? '', 'sql-wasm.wasm'),
    join(app.getAppPath(), 'build-assets', 'sql-wasm.wasm'),
    join(process.cwd(), 'build-assets', 'sql-wasm.wasm'),
    join(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm')
  ]
  const found = candidates.find((candidate) => candidate && existsSync(candidate))
  if (!found) {
    throw new Error('sql-wasm.wasm mancante: esegui "npm install" oppure reinstalla HackForge.')
  }
  return found
}

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 1080,
    minHeight: 720,
    backgroundColor: '#0b0c0f',
    title: 'HackForge',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://') && !url.startsWith('http://localhost')) event.preventDefault()
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    await mainWindow.loadURL(devUrl)
  } else {
    await mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  app.setName('HackForge')

  const dataDir = app.getPath('userData')
  const cacheDir = join(dataDir, 'cache')
  const buildsRoot = join(app.getPath('documents'), 'HackForge')

  let store: Store
  try {
    store = await Store.open({ file: join(dataDir, 'hackforge.db'), wasmPath: resolveWasm() })
  } catch (error) {
    console.error('Impossibile aprire il database', error)
    app.quit()
    return
  }

  registerIpc({ store, cacheDir, buildsRoot, dataDir })
  await createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
