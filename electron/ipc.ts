import { app, dialog, ipcMain, shell } from 'electron'
import { chmod, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  AnalysisResult,
  BuildProgress,
  BuildRequest,
  BuildResult,
  CompatReport,
  CompatStage,
  DriveInfo,
  EnvInfo,
  HardwareProfile,
  InstallerEnv,
  InstallerRequest,
  InstallerResult,
  MachineRecord,
  PartitionOptions,
  PartitionPlan,
  VersionOption
} from '../shared/types'
import { listDrives } from './drives'
import { analyzeMachine, runBuild, reuseBuild, type SessionDeps } from './session'
import { evaluate, listVersions, recommendVersion } from './compat/engine'
import { releaseById } from './compat/releases'
import { cancelInstaller, inspectLocalInstaller, installerEnv, runInstaller } from './installer/engine'
import { adviseLocal, ollamaStatus } from './ai/ollama'
import { scanPanicLogs } from './diagnostics/panic'
import { buildPartitionPlan } from './usb/plan'
import { detectHostOs } from './hardware/probe'

export interface IpcDeps extends SessionDeps {
  dataDir: string
}

export function registerIpc(deps: IpcDeps): void {
  ipcMain.handle('env', async (): Promise<EnvInfo> => {
    const ollama = await ollamaStatus()
    return {
      platform: process.platform,
      hostOs: detectHostOs(),
      appVersion: app.getVersion(),
      dataDir: deps.dataDir,
      cacheDir: deps.cacheDir,
      ollama: {
        available: ollama.available,
        url: ollama.url,
        model: ollama.model,
        models: ollama.models,
        error: ollama.error
      }
    }
  })

  ipcMain.handle('machine:analyze', async (): Promise<AnalysisResult> => analyzeMachine(deps))

  ipcMain.handle('drives:list', async (): Promise<DriveInfo[]> => listDrives())

  ipcMain.handle('history:list', async (): Promise<MachineRecord[]> => deps.store.listMachines())

  ipcMain.handle('machine:get', async (_event, id: string) => deps.store.getMachine(id))

  ipcMain.handle('versions:list', async (_event, profile: HardwareProfile): Promise<VersionOption[]> => {
    const best = recommendVersion(profile)
    return listVersions(profile).map((option) => ({ ...option, recommended: option.id === best?.id }))
  })

  ipcMain.handle(
    'compat:evaluate',
    async (
      _event,
      request: { profile: HardwareProfile; versionId: string; stage: CompatStage; efiPath?: string }
    ): Promise<CompatReport> => evaluate(request.profile, request.versionId, request.stage)
  )

  ipcMain.handle('ai:advise', async (_event, request: { profile: HardwareProfile; report: CompatReport; question?: string }) =>
    adviseLocal(request)
  )

  ipcMain.handle(
    'partition:plan',
    async (
      _event,
      request: { profile: HardwareProfile; options: PartitionOptions }
    ): Promise<PartitionPlan> => buildPartitionPlan(request.profile, request.options)
  )

  ipcMain.handle('installer:env', async (): Promise<InstallerEnv> => installerEnv(deps.buildsRoot))

  ipcMain.handle('installer:start', async (event, request: InstallerRequest): Promise<InstallerResult> => {
    const release = releaseById(request.macosVersionId)
    if (!release) throw new Error(`Versione macOS non riconosciuta: ${request.macosVersionId}`)
    const root = join(deps.buildsRoot, 'installer')
    const outputDir =
      request.outputDir?.trim() ||
      (request.engine === 'macrecovery'
        ? join(root, `recovery-${release.id}`, 'com.apple.recovery.boot')
        : join(root, `gibmacos-${release.id}`))
    return runInstaller({
      cacheDir: deps.cacheDir,
      request: { ...request, outputDir },
      onProgress: (progress) => {
        if (!event.sender.isDestroyed()) event.sender.send('installer:progress', progress)
      }
    })
  })

  ipcMain.handle('installer:pick', async (): Promise<InstallerResult | null> => {
    const picked = await dialog.showOpenDialog({
      title: 'Scegli un installer macOS già scaricato',
      properties: ['openFile'],
      filters: [
        { name: 'Installer macOS', extensions: ['pkg', 'dmg', 'iso', 'cdr', 'app'] },
        { name: 'Tutti i file', extensions: ['*'] }
      ]
    })
    if (picked.canceled || picked.filePaths.length === 0) return null
    return inspectLocalInstaller(picked.filePaths[0]!)
  })

  ipcMain.handle('installer:cancel', async (): Promise<void> => {
    cancelInstaller()
  })

  ipcMain.handle('panic:scan', async (_event, request?: { path?: string }) => scanPanicLogs(request?.path))

  ipcMain.handle('build:start', async (event, request: BuildRequest): Promise<BuildResult> => {
    const workspace =
      request.workspaceDir?.trim() ||
      join(deps.buildsRoot, `${request.macosVersionId}-${request.profile.fingerprint.slice(0, 8)}`)
    return runBuild(deps, { ...request, workspaceDir: workspace }, (progress: BuildProgress) => {
      if (!event.sender.isDestroyed()) event.sender.send('build:progress', progress)
    })
  })

  ipcMain.handle('build:reuse', async (_event, request: { buildId: string; workspaceDir: string }): Promise<BuildResult> => {
    const workspace =
      request.workspaceDir?.trim() || join(deps.buildsRoot, `reuse-${request.buildId.slice(0, 8)}`)
    return reuseBuild(deps, request.buildId, workspace)
  })

  ipcMain.handle('script:save', async (_event, request: { content: string; filename: string }): Promise<string | null> => {
    const safeName = basename(request.filename)
    const result = await dialog.showSaveDialog({
      title: 'Salva script',
      defaultPath: join(app.getPath('documents'), safeName),
      filters: [{ name: 'Script', extensions: [safeName.endsWith('.ps1') ? 'ps1' : 'sh'] }]
    })
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, request.content, 'utf8')
    if (result.filePath.endsWith('.sh')) await chmod(result.filePath, 0o755)
    return result.filePath
  })

  ipcMain.handle('app:openPath', async (_event, path: string): Promise<void> => {
    if (path) await shell.openPath(path)
  })

  ipcMain.handle('app:readText', async (_event, path: string): Promise<string> => {
    if (!path.startsWith(deps.buildsRoot) || !path.endsWith('.txt')) {
      throw new Error('Lettura non consentita')
    }
    return readFile(path, 'utf8')
  })
}
