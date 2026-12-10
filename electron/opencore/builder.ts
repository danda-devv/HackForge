import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import type { BuildCheck, ConfigOverrides, HardwareProfile } from '../../shared/types'
import type { MacOsRelease } from '../compat/releases'
import { applicableModules, buildContext } from '../modules/catalog'
import type { LogFn, ModuleProvider } from '../modules/provider'
import { buildOpenCoreConfig, planPlatform, randomSerial, type KextFile, type SerialInfo } from './config'
import { loadAmdVanillaPatches } from './amdPatches'
import { generateSerial, stageTool, validateConfig } from './tools'
import { buildPlist, parsePlist, plistGet, plistString, type PlistValue } from '../util/plist'

export interface BuildInput {
  profile: HardwareProfile
  release: MacOsRelease
  workspace: string
  provider: ModuleProvider
  log: LogFn
  overrides?: ConfigOverrides | null
  /** Cache delle patch AMD Vanilla (riusata tra build diverse). */
  cacheDir: string
  offline?: boolean
}

export interface EfiBuildOutput {
  ok: boolean
  efiPath: string
  configPath: string | null
  openCoreVersion: string | null
  kexts: KextFile[]
  drivers: string[]
  ssdts: string[]
  tools: string[]
  checks: BuildCheck[]
  notes: string[]
  bootArgs: string
  serial: SerialInfo
  configSha256: string | null
}

const MODULE_SORT = ['Lilu.kext', 'VirtualSMC.kext']

async function copyIfExists(source: string, target: string): Promise<boolean> {
  if (!existsSync(source)) return false
  await mkdir(dirname(target), { recursive: true })
  await cp(source, target, { recursive: true })
  return true
}

function sortKexts(kexts: KextFile[]): KextFile[] {
  return [...kexts].sort((a, b) => {
    const ai = MODULE_SORT.indexOf(a.name)
    const bi = MODULE_SORT.indexOf(b.name)
    const aRank = ai === -1 ? 100 : ai
    const bRank = bi === -1 ? 100 : bi
    if (aRank !== bRank) return aRank - bRank
    return a.name.localeCompare(b.name)
  })
}

async function readKextInfo(kextPath: string, name: string): Promise<KextFile | null> {
  const infoPath = join(kextPath, 'Contents', 'Info.plist')
  if (!existsSync(infoPath)) return null
  const parsed = parsePlist(await readFile(infoPath, 'utf8'))
  const bundleId = plistString(parsed, 'CFBundleIdentifier')
  const executable = plistString(parsed, 'CFBundleExecutable')
  if (!bundleId) return null
  return {
    name,
    bundleId,
    executablePath: executable ? `Contents/MacOS/${executable}` : ''
  }
}

export async function buildEfi(input: BuildInput): Promise<EfiBuildOutput> {
  const { profile, release, workspace, provider } = input
  const logLines: string[] = []
  const log: LogFn = (level, message) => {
    logLines.push(`[${level}] ${message}`)
    input.log(level, message)
  }
  const checks: BuildCheck[] = []
  const add = (check: BuildCheck): void => {
    checks.push(check)
    input.log(check.status === 'fail' ? 'error' : check.status === 'warn' ? 'warn' : 'ok', `${check.label}: ${check.detail}`)
  }

  const efiRoot = join(workspace, 'EFI')
  const ocDir = join(efiRoot, 'OC')
  const kextsDir = join(ocDir, 'Kexts')
  const driversDir = join(ocDir, 'Drivers')
  const acpiDir = join(ocDir, 'ACPI')
  const toolsDir = join(ocDir, 'Tools')

  await rm(efiRoot, { recursive: true, force: true })
  await Promise.all([
    mkdir(join(efiRoot, 'BOOT'), { recursive: true }),
    mkdir(kextsDir, { recursive: true }),
    mkdir(driversDir, { recursive: true }),
    mkdir(acpiDir, { recursive: true }),
    mkdir(toolsDir, { recursive: true })
  ])

  const notes: string[] = []
  const plan = planPlatform(profile, release)

  // 1. OpenCore
  log('info', 'Fase 1/5 — preparazione OpenCore')
  const openCore = await provider.ensureOpenCore(log)
  if (!openCore.ok || !openCore.root) {
    add({
      id: 'opencore',
      label: 'Pacchetto OpenCore',
      status: 'fail',
      detail: openCore.error ?? 'Download non riuscito'
    })
    return {
      ok: false,
      efiPath: efiRoot,
      configPath: null,
      openCoreVersion: null,
      kexts: [],
      drivers: [],
      ssdts: [],
      tools: [],
      checks,
      notes,
      bootArgs: '',
      serial: { model: plan.smbiosModel, serial: '', mlb: '', uuid: '' },
      configSha256: null
    }
  }

  await copyIfExists(join(openCore.root, 'X64', 'EFI', 'BOOT', 'BOOTx64.efi'), join(efiRoot, 'BOOT', 'BOOTx64.efi'))
  await copyIfExists(join(openCore.root, 'X64', 'EFI', 'OC', 'OpenCore.efi'), join(ocDir, 'OpenCore.efi'))
  await copyIfExists(join(openCore.root, 'X64', 'EFI', 'OC', 'Resources'), join(ocDir, 'Resources'))
  add({
    id: 'opencore',
    label: 'Pacchetto OpenCore',
    status: 'pass',
    detail: `OpenCore ${openCore.version} pronto (${openCore.cached ? 'dalla cache' : 'scaricato ora'})`
  })

  // 2. Driver UEFI
  const drivers: string[] = []
  const coreDrivers: { name: string; required: boolean }[] = [
    { name: 'OpenRuntime.efi', required: true },
    { name: 'ResetNvramEntry.efi', required: false }
  ]
  for (const driver of coreDrivers) {
    const copied = await copyIfExists(
      join(openCore.root, 'X64', 'EFI', 'OC', 'Drivers', driver.name),
      join(driversDir, driver.name)
    )
    if (copied) drivers.push(driver.name)
    else if (driver.required) {
      add({ id: `driver-${driver.name}`, label: driver.name, status: 'fail', detail: 'Driver obbligatorio mancante nel pacchetto OpenCore' })
    } else {
      add({ id: `driver-${driver.name}`, label: driver.name, status: 'warn', detail: 'Driver opzionale non presente nel pacchetto' })
    }
  }

  const hfs = await provider.ensureRawFile(
    'ocbinarydata',
    'https://raw.githubusercontent.com/acidanthera/OcBinaryData/master/Drivers/HfsPlus.efi',
    'HfsPlus.efi',
    log
  )
  if (hfs && (await copyIfExists(hfs, join(driversDir, 'HfsPlus.efi')))) {
    drivers.push('HfsPlus.efi')
  } else {
    add({
      id: 'driver-hfsplus',
      label: 'HfsPlus.efi',
      status: 'fail',
      detail: 'Non scaricato: senza questo driver l’installer HFS+ non è leggibile'
    })
  }
  add({
    id: 'drivers',
    label: 'Driver UEFI',
    status: drivers.length >= 2 ? 'pass' : 'fail',
    detail: drivers.length > 0 ? drivers.join(', ') : 'Nessun driver copiato'
  })

  // 3. Kext
  log('info', 'Fase 2/5 — download e verifica dei kext')
  const kexts: KextFile[] = []
  const cacheKexts: { name: string; path: string }[] = []
  const moduleContext = buildContext(profile, release)
  for (const { def } of applicableModules(profile, release)) {
    const result = await provider.ensureModule(def, moduleContext, log)
    if (!result.ok) continue
    for (const kext of result.kexts) {
      const info = await readKextInfo(kext.path, kext.name)
      if (!info) {
        log('warn', `${kext.name}: Info.plist non leggibile, kext ignorato`)
        continue
      }
      if (kexts.some((existing) => existing.name === info.name)) continue
      kexts.push(info)
      cacheKexts.push(kext)
    }
  }

  const removed = new Set(input.overrides?.removeKexts ?? [])
  const sorted = sortKexts(kexts).filter((kext) => {
    if (!removed.has(kext.name)) return true
    log('warn', `${kext.name} escluso dalla EFI: correzione dopo analisi del panic`)
    return false
  })
  for (const kext of sorted) {
    const source = cacheKexts.find((item) => item.name === kext.name)
    if (!source) continue
    await rm(join(kextsDir, kext.name), { recursive: true, force: true })
    await cp(source.path, join(kextsDir, kext.name), { recursive: true })
  }

  const planned = applicableModules(profile, release).flatMap((entry) => entry.kexts)
  const missing = planned.filter((name) => !sorted.some((kext) => kext.name === name))
  add({
    id: 'kexts',
    label: 'Kext',
    status: missing.length === 0 ? 'pass' : sorted.length >= 2 ? 'warn' : 'fail',
    detail:
      missing.length === 0
        ? `${sorted.length} kext installati`
        : `${sorted.length} installati, mancanti: ${missing.join(', ')}`
  })

  const executableMissing = sorted.filter(
    (kext) => kext.executablePath && !existsSync(join(kextsDir, kext.name, kext.executablePath))
  )
  add({
    id: 'kext-executables',
    label: 'Binari dei kext',
    status: executableMissing.length === 0 ? 'pass' : 'fail',
    detail:
      executableMissing.length === 0
        ? 'Tutti gli eseguibili dichiarati esistono'
        : `Eseguibili mancanti: ${executableMissing.map((kext) => kext.name).join(', ')}`
  })

  // Dipendenze fra kext (fase di verifica 2)
  const bundleIds = new Map(sorted.map((kext) => [kext.bundleId, kext.name]))
  const dependencyProblems: string[] = []
  for (const kext of sorted) {
    const info = parsePlist(await readFile(join(kextsDir, kext.name, 'Contents', 'Info.plist'), 'utf8'))
    const libraries = plistGet(info, 'OSBundleLibraries')
    if (!libraries || typeof libraries !== 'object' || Array.isArray(libraries)) continue
    for (const dependency of Object.keys(libraries)) {
      if (dependency.startsWith('com.apple.')) continue
      if (!bundleIds.has(dependency)) dependencyProblems.push(`${kext.name} → ${dependency}`)
    }
  }
  add({
    id: 'kext-dependencies',
    label: 'Dipendenze kext',
    status: dependencyProblems.length === 0 ? 'pass' : 'fail',
    detail:
      dependencyProblems.length === 0
        ? 'Tutte le dipendenze non Apple sono soddisfatte'
        : `Dipendenze mancanti: ${dependencyProblems.join('; ')}`
  })

  const liluIndex = sorted.findIndex((kext) => kext.bundleId === 'as.vit9696.Lilu')
  const pluginIndex = sorted.findIndex((kext) => kext.bundleId !== 'as.vit9696.Lilu' && /ASPP|vit9696|acidanthera/i.test(kext.bundleId))
  add({
    id: 'kext-order',
    label: 'Ordine di caricamento',
    status: liluIndex === -1 || pluginIndex === -1 || liluIndex < pluginIndex ? 'pass' : 'fail',
    detail: liluIndex === -1 ? 'Lilu non presente' : 'Lilu caricato prima dei plugin'
  })

  // 4. ACPI
  const ssdts: string[] = []
  for (const ssdt of plan.ssdts) {
    const source = join(openCore.root, 'Docs', 'AcpiSamples', 'Binaries', `${ssdt}.aml`)
    if (existsSync(source)) {
      await cp(source, join(acpiDir, `${ssdt}.aml`))
      ssdts.push(ssdt)
    } else {
      log('warn', `${ssdt}.aml non presente nel pacchetto OpenCore`)
    }
  }
  add({
    id: 'acpi',
    label: 'Tabelle ACPI',
    status: ssdts.length > 0 ? 'pass' : 'warn',
    detail: ssdts.length > 0 ? ssdts.join(', ') : 'Nessuna SSDT copiata'
  })

  // 5. Tool di diagnostica
  const tools: string[] = []
  if (await copyIfExists(join(openCore.root, 'X64', 'EFI', 'OC', 'Tools', 'OpenShell.efi'), join(toolsDir, 'OpenShell.efi'))) {
    tools.push('OpenShell.efi')
  }

  // 6. Seriale SMBIOS valido
  const toolRoot = join(workspace, '.hackforge', 'tools')
  const macserial = await stageTool(openCore.root, 'macserial', 'macserial', toolRoot)
  const serialResult = await generateSerial(plan.smbiosModel, macserial)
  let serial: SerialInfo = serialResult.info
  if (!serialResult.generated) {
    serial = { ...serial, serial: randomSerial(12) }
    add({
      id: 'serial',
      label: 'Seriale SMBIOS',
      status: 'warn',
      detail: `${serialResult.error ?? 'generazione non riuscita'}: verifica con GenSMBIOS prima di usare iCloud/iMessage`
    })
  } else {
    add({
      id: 'serial',
      label: 'Seriale SMBIOS',
      status: 'pass',
      detail: `Seriale e MLB generati da macserial per ${plan.smbiosModel}`
    })
  }

  // 6b. Patch kernel AMD (AMD-OSX/AMD_Vanilla, core count già impostato)
  let kernelPatches: PlistValue[] = []
  if (/amd/i.test(profile.cpu.vendor)) {
    log('info', `Fase 3/5 — patch kernel AMD per ${profile.cpu.cores} core fisici`)
    const amd = await loadAmdVanillaPatches({
      cores: profile.cpu.cores,
      cacheDir: input.cacheDir,
      offline: input.offline
    })
    if (amd.ok) {
      kernelPatches = amd.patches
      add({
        id: 'amd-patches',
        label: 'Patch kernel AMD',
        status: 'pass',
        detail: `${amd.patches.length} patch AMD Vanilla (${amd.coreCount} core fisici, ${amd.source === 'cache' ? 'da cache' : 'scaricate ora'})`
      })
      notes.push(
        `Patch AMD Vanilla incluse in Kernel.Patch (${amd.coreCount} core fisici). Non modificarle: il numero di core è già quello della tua CPU.`
      )
    } else {
      add({
        id: 'amd-patches',
        label: 'Patch kernel AMD',
        status: 'warn',
        detail: `${amd.error}. La EFI non si avvierà su CPU AMD finché le patch non vengono aggiunte in Kernel.Patch.`
      })
    }
  }

  // 7. Config
  log('info', 'Fase 3/5 — generazione config.plist')
  const generated = buildOpenCoreConfig({
    profile,
    release,
    kexts: sorted,
    drivers,
    ssdts,
    tools,
    serial,
    bootArgs: [],
    openCoreVersion: openCore.version ?? 'sconosciuta',
    laptop: profile.laptop,
    overrides: input.overrides ?? null,
    kernelPatches
  })
  notes.push(...generated.notes)

  const configPath = join(ocDir, 'config.plist')
  const configText = buildPlist(generated.config, {
    comment: `HackForge — ${release.name} su ${profile.label}\nGenerato il ${new Date().toISOString()}\nOpenCore ${openCore.version ?? '?'}`
  })
  await writeFile(configPath, configText, 'utf8')
  const configSha256 = createHash('sha256').update(configText).digest('hex')

  const reparsed = parsePlist(configText)
  const kernelAdd = plistGet(reparsed, 'Kernel.Add')
  add({
    id: 'config-parse',
    label: 'config.plist leggibile',
    status: reparsed && Array.isArray(kernelAdd) && kernelAdd.length > 0 ? 'pass' : 'fail',
    detail:
      reparsed && Array.isArray(kernelAdd)
        ? `plist valido, ${kernelAdd.length} kext dichiarati`
        : 'Il plist generato non è rileggibile'
  })

  const treeOk = ['BOOTx64.efi', 'OpenCore.efi'].every((file) =>
    existsSync(join(file === 'BOOTx64.efi' ? join(efiRoot, 'BOOT') : ocDir, file))
  )
  add({
    id: 'efi-tree',
    label: 'Struttura EFI',
    status: treeOk && existsSync(configPath) ? 'pass' : 'fail',
    detail: treeOk ? 'EFI/BOOT e EFI/OC complete' : 'File di avvio mancanti'
  })

  // 8. Verifica finale con ocvalidate (se disponibile per la piattaforma)
  log('info', 'Fase 4/5 — validazione con ocvalidate')
  const ocvalidate = await stageTool(openCore.root, 'ocvalidate', 'ocvalidate', toolRoot)
  const validation = await validateConfig(ocvalidate, configPath)
  if (validation.skipped) {
    add({ id: 'ocvalidate', label: 'ocvalidate', status: 'warn', detail: 'Binario non disponibile per questa piattaforma' })
  } else {
    add({
      id: 'ocvalidate',
      label: 'ocvalidate',
      status: validation.ok ? 'pass' : 'fail',
      detail: validation.ok
        ? 'Nessun problema rilevato nel config.plist'
        : validation.output.split('\n').filter(Boolean).slice(-6).join(' | ')
    })
  }

  // 9. Avvisi noti per piattaforma
  if (release.ord >= 16) {
    add({
      id: 'usb-map',
      label: 'Mappatura USB',
      status: 'warn',
      detail:
        'Da Monterey in su XhciPortLimit non è più affidabile: crea una mappa USB con USBToolBox dopo l’installazione.'
    })
  }
  if (profile.firmware.secureBoot) {
    add({ id: 'secureboot', label: 'Secure Boot', status: 'warn', detail: 'Disattiva Secure Boot nel BIOS prima di avviare la USB.' })
  }

  log('info', 'Fase 5/5 — EFI completata')
  const failures = checks.filter((check) => check.status === 'fail')
  return {
    ok: failures.length === 0,
    efiPath: efiRoot,
    configPath,
    openCoreVersion: openCore.version,
    kexts: sorted,
    drivers,
    ssdts,
    tools,
    checks,
    notes,
    bootArgs: generated.bootArgs,
    serial,
    configSha256
  }
}
