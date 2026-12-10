import { contextBridge, ipcRenderer } from 'electron'
import type { BuildProgress, HackForgeApi, InstallerProgress } from '../shared/types'

const api: HackForgeApi = {
  env: () => ipcRenderer.invoke('env'),
  analyze: () => ipcRenderer.invoke('machine:analyze'),
  drives: () => ipcRenderer.invoke('drives:list'),
  history: () => ipcRenderer.invoke('history:list'),
  machine: (id: string) => ipcRenderer.invoke('machine:get', id),
  versions: (profile) => ipcRenderer.invoke('versions:list', profile),
  evaluate: (request) => ipcRenderer.invoke('compat:evaluate', request),
  advise: (request) => ipcRenderer.invoke('ai:advise', request),
  plan: (request) => ipcRenderer.invoke('partition:plan', request),
  installerEnv: () => ipcRenderer.invoke('installer:env'),
  installerStart: (request) => ipcRenderer.invoke('installer:start', request),
  installerPick: () => ipcRenderer.invoke('installer:pick'),
  installerCancel: () => ipcRenderer.invoke('installer:cancel'),
  build: (request) => ipcRenderer.invoke('build:start', request),
  panicScan: (request) => ipcRenderer.invoke('panic:scan', request),
  reuse: (request) => ipcRenderer.invoke('build:reuse', request),
  saveScript: (request) => ipcRenderer.invoke('script:save', request),
  openPath: (path: string) => ipcRenderer.invoke('app:openPath', path),
  readText: (path: string) => ipcRenderer.invoke('app:readText', path),
  onProgress: (callback: (event: BuildProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: BuildProgress): void => callback(progress)
    ipcRenderer.on('build:progress', listener)
    return () => ipcRenderer.removeListener('build:progress', listener)
  },
  onInstallerProgress: (callback: (event: InstallerProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: InstallerProgress): void => callback(progress)
    ipcRenderer.on('installer:progress', listener)
    return () => ipcRenderer.removeListener('installer:progress', listener)
  }
}

contextBridge.exposeInMainWorld('hackforge', api)
