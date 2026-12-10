import { chmod, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type {
  AnalysisResult,
  BuildProgress,
  BuildRequest,
  BuildResult,
} from '../shared/types'
import { probeHardware } from './hardware/probe'
import { evaluate } from './compat/engine'
import { releaseById } from './compat/releases'
import { GithubProvider } from './modules/provider'
import { buildEfi } from './opencore/builder'
import { buildInstructions } from './report/instructions'
import { finalizeUsbScript } from './usb/plan'
import type { Store } from './db/store'

export interface SessionDeps {
  store: Store
  cacheDir: string
  buildsRoot: string
}

export async function analyzeMachine(deps: SessionDeps): Promise<AnalysisResult> {
  const profile = await probeHardware()
  const machine = await deps.store.upsertMachine(profile)
  const previous = deps.store.latestBuildForFingerprint(profile.fingerprint)
  return { profile, cached: Boolean(previous), machine }
}

export async function runBuild(
  deps: SessionDeps,
  request: BuildRequest,
  onProgress: (event: BuildProgress) => void
): Promise<BuildResult> {
  const release = releaseById(request.macosVersionId)
  if (!release) throw new Error(`Versione macOS non riconosciuta: ${request.macosVersionId}`)

  const report = evaluate(request.profile, release.id, 'pre-build')
  if (report.blockers > 0 && !request.allowPartial) {
    const blockers = report.issues.filter((issue) => issue.severity === 'blocker')
    throw new Error(
      `Impossibile procedere: ${blockers.length} incompatibilità bloccanti.\n${blockers.map((issue) => `- ${issue.title}`).join('\n')}\nPuoi comunque forzare la preparazione della EFI dalla schermata di compatibilità.`
    )
  }

  await mkdir(request.workspaceDir, { recursive: true })
  const provider = new GithubProvider({ cacheDir: deps.cacheDir })

  let percent = 5
  let phase: BuildProgress['phase'] = 'opencore'
  onProgress({ phase, percent, message: `Analisi accettata, preparo ${release.name}`, level: 'info' })

  for (const reason of request.overrides?.reasons ?? []) {
    onProgress({ phase: 'opencore', percent: 4, message: `Correzione da panic: ${reason}`, level: 'warn' })
  }

  const result = await buildEfi({
    profile: request.profile,
    release,
    workspace: request.workspaceDir,
    provider,
    cacheDir: deps.cacheDir,
    overrides: request.overrides ?? null,
    log: (level, message) => {
      const phaseMatch = message.match(/Fase\s+(\d)\/5/)
      if (phaseMatch?.[1]) {
        const index = Number(phaseMatch[1])
        const phases: BuildProgress['phase'][] = ['opencore', 'kexts', 'config', 'verify', 'report']
        phase = phases[index - 1] ?? phase
        percent = Math.min(92, 8 + index * 17)
      } else {
        percent = Math.min(94, percent + 1)
      }
      onProgress({ phase, percent, message, level })
    }
  })

  onProgress({ phase: 'report', percent: 96, message: 'Scrivo istruzioni.txt', level: 'info' })
  const finalReport = evaluate(request.profile, release.id, 'post-build', result.checks)
  const instructions = buildInstructions({
    profile: request.profile,
    release,
    report: finalReport,
    openCoreVersion: result.openCoreVersion,
    efiPath: result.efiPath,
    kexts: result.kexts.map((kext) => kext.name),
    drivers: result.drivers,
    ssdts: result.ssdts,
    checks: result.checks,
    serial: result.serial,
    bootArgs: result.bootArgs,
    notes: result.notes,
    usbDevice: request.usbDevice,
    configSha256: result.configSha256,
    installer: request.installer ?? null
  })
  const instructionsPath = join(request.workspaceDir, 'istruzioni.txt')
  await writeFile(instructionsPath, instructions, 'utf8')

  let scriptPath: string | null = null
  if (request.usbScript) {
    const filename = process.platform === 'win32' ? 'prepara-usb.ps1' : 'prepara-usb.sh'
    scriptPath = join(request.workspaceDir, filename)
    const script = finalizeUsbScript(
      request.usbScript,
      result.efiPath,
      request.usbDevice ?? '',
      request.installer?.recoveryDir ?? null
    )
    await writeFile(scriptPath, script, 'utf8')
    if (process.platform !== 'win32') await chmod(scriptPath, 0o755)
  }

  const machine = await deps.store.upsertMachine(request.profile)
  const buildRecord = await deps.store.recordBuild({
    machineId: machine.id,
    macosVersion: release.id,
    macosName: release.name,
    openCoreVersion: result.openCoreVersion ?? 'sconosciuta',
    efiPath: result.efiPath,
    instructionsPath,
    kexts: result.kexts.map((kext) => kext.name),
    checks: result.checks,
    status: result.ok ? 'ready' : 'incomplete'
  })

  onProgress({
    phase: 'done',
    percent: 100,
    message: result.ok ? 'EFI pronta e salvata nello storico' : 'EFI preparata con avvisi da controllare',
    level: result.ok ? 'ok' : 'warn'
  })

  return {
    ok: result.ok,
    efiPath: result.efiPath,
    instructionsPath,
    openCoreVersion: result.openCoreVersion,
    macosVersionId: release.id,
    macosName: release.name,
    kexts: result.kexts.map((kext) => kext.name),
    drivers: result.drivers,
    checks: result.checks,
    log: [
      ...result.checks.map((check) => `[${check.status}] ${check.label}: ${check.detail}`),
      ...(scriptPath ? [`[ok] Script USB: ${scriptPath}`] : [])
    ],
    efiSha256: result.configSha256,
    buildId: buildRecord.id,
    reusedFrom: null
  }
}

export async function reuseBuild(
  deps: SessionDeps,
  buildId: string,
  workspaceDir: string
): Promise<BuildResult> {
  const record = deps.store.getBuild(buildId)
  if (!record) throw new Error('Configurazione non trovata nello storico')
  if (!existsSync(record.efiPath)) {
    throw new Error(`La EFI salvata non esiste più: ${record.efiPath}. Rigenerala con una nuova preparazione.`)
  }

  await mkdir(workspaceDir, { recursive: true })
  const target = join(workspaceDir, 'EFI')
  await rm(target, { recursive: true, force: true })
  await cp(record.efiPath, target, { recursive: true })

  let instructionsPath = join(workspaceDir, 'istruzioni.txt')
  if (existsSync(record.instructionsPath)) {
    const content = await readFile(record.instructionsPath, 'utf8')
    await writeFile(instructionsPath, content.replace(/Percorso EFI: .*/, `Percorso EFI: ${target}`), 'utf8')
  } else {
    await writeFile(
      instructionsPath,
      `HackForge — configurazione riutilizzata\n\nEFI: ${target}\nVersione: ${record.macosName}\nOpenCore: ${record.openCoreVersion}\n\nCopia la cartella EFI nella partizione EFI della chiavetta.\n`,
      'utf8'
    )
  }

  await deps.store.recordBuild({
    machineId: record.machineId,
    macosVersion: record.macosVersion,
    macosName: record.macosName,
    openCoreVersion: record.openCoreVersion,
    efiPath: target,
    instructionsPath,
    kexts: record.kexts,
    checks: record.checks,
    status: 'reused'
  })

  return {
    ok: true,
    efiPath: target,
    instructionsPath,
    openCoreVersion: record.openCoreVersion,
    macosVersionId: record.macosVersion,
    macosName: record.macosName,
    kexts: record.kexts,
    drivers: [],
    checks: [
      {
        id: 'reuse',
        label: 'Configurazione riutilizzata',
        status: 'pass',
        detail: `Copiata dalla build del ${new Date(record.createdAt).toLocaleString('it-IT')}`
      },
      ...record.checks
    ],
    log: [`[ok] EFI riutilizzata da ${record.id}`],
    efiSha256: null,
    buildId: record.id,
    reusedFrom: record.id
  }
}
