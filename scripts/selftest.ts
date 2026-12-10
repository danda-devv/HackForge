/**
 * Self-test headless: verifica il motore di compatibilità, la generazione del
 * config.plist e l'assemblaggio della EFI senza interfaccia grafica.
 *
 *   npx tsx scripts/selftest.ts            # fixture, nessuna rete
 *   npx tsx scripts/selftest.ts --network  # usa OpenCore/kext reali e ocvalidate
 */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { format } from 'node:util'
import type { BuildCheck, HardwareProfile, NetInfo } from '../shared/types'
import { buildContext, applicableModules, planModules } from '../electron/modules/catalog'
import { evaluate, listVersions, recommendVersion } from '../electron/compat/engine'
import { releaseById } from '../electron/compat/releases'
import { buildOpenCoreConfig } from '../electron/opencore/config'
import { buildEfi } from '../electron/opencore/builder'
import { buildInstructions } from '../electron/report/instructions'
import { buildPartitionPlan, finalizeUsbScript } from '../electron/usb/plan'
import { analyzePanicText, overridesFromPanic } from '../electron/diagnostics/panic'
import {
  buildInstallerArgs,
  ensureGibMacOS,
  ensureMacrecovery,
  inspectLocalInstaller,
  installerEnv,
  parseInstallerPercent
} from '../electron/installer/engine'
import { Store } from '../electron/db/store'
import { parsePlist, plistGet, plistString } from '../electron/util/plist'
import type { ModuleProvider, ModuleResult } from '../electron/modules/provider'
import { GithubProvider } from '../electron/modules/provider'

let failures = 0
let passes = 0

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    passes += 1
    console.log(`  ok   ${name}`)
  } else {
    failures += 1
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function network(overrides: partialNetwork): NetInfo {
  return {
    kind: 'ethernet',
    vendor: 'Intel',
    model: 'I219-V',
    pnpId: '8086:15bc',
    driver: '',
    ...overrides
  }
}

type partialNetwork = Partial<{ kind: 'ethernet' | 'wifi' | 'bluetooth' | 'other'; vendor: string; model: string; pnpId: string }>

function baseProfile(overrides: Partial<HardwareProfile> & { cpuModel?: string; generation?: number; flags?: string[] }): HardwareProfile {
  const model = overrides.cpuModel ?? 'Intel(R) Core(TM) i7-9700K CPU @ 3.60GHz'
  return {
    os: 'linux',
    collectedAt: new Date().toISOString(),
    cpu: {
      vendor: 'GenuineIntel',
      model,
      family: 'Intel Core i7',
      generation: overrides.generation ?? 9,
      cores: 8,
      threads: 8,
      arch: 'x64',
      flags: overrides.flags ?? ['sse4_2', 'avx2']
    },
    board: {
      vendor: 'ASUSTeK COMPUTER INC.',
      model: 'ROG STRIX Z390-E GAMING',
      productName: 'System Product Name',
      biosVendor: 'American Megatrends',
      biosVersion: '2801',
      biosDate: '2020-01-01'
    },
    firmware: { mode: 'uefi', secureBoot: false },
    memoryGb: 32,
    gpus: [{ vendor: 'AMD', model: 'Radeon RX 580 Series', pnpId: '1002:67df', vramGb: 8, driver: 'amdgpu', integrated: false }],
    storage: [
      {
        device: '/dev/nvme0n1',
        model: 'Samsung SSD 970 EVO Plus 1TB',
        sizeGb: 931,
        bus: 'nvme',
        removable: false,
        rotational: false,
        mountpoints: ['/']
      }
    ],
    network: [network({})],
    audio: [{ vendor: 'Realtek', model: 'ALC892', pnpId: '10ec:0892' }],
    usbControllers: [],
    laptop: false,
    fingerprint: `fixture-${Math.random().toString(16).slice(2)}`,
    label: 'Fixture',
    warnings: [],
    sources: {},
    ...overrides
  }
}

async function fixturesTest(): Promise<void> {
  console.log('\n== Compatibilità')

  const coffee = baseProfile({})
  const sonoma = evaluate(coffee, 'sonoma')
  check('i7-9700K + RX 580: Sonoma senza bloccanti', sonoma.blockers === 0, JSON.stringify(sonoma.issues.map((issue) => issue.title)))
  const versions = listVersions(coffee)
  const recommended = recommendVersion(coffee)
  check('i7-9700K: esiste una versione consigliata', recommended !== null)
  check('i7-9700K: Sonoma selezionabile', versions.find((version) => version.id === 'sonoma')?.supported === true)
  check('i7-9700K: nessun blocco su Catalina', evaluate(coffee, 'catalina').blockers === 0)

  const rtx = baseProfile({
    cpuModel: 'AMD Ryzen 5 3600 6-Core Processor',
    generation: undefined,
    gpus: [{ vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3070', pnpId: '10de:2484', vramGb: 8, driver: 'nvidia', integrated: false }]
  })
  rtx.cpu.vendor = 'AuthenticAMD'
  rtx.cpu.generation = null
  const rtxReport = evaluate(rtx, 'sonoma')
  check('RTX 3070: bloccante su Sonoma', rtxReport.blockers > 0)
  check(
    'RTX 3070: propone un ricambio AMD',
    rtxReport.issues.some((issue) => issue.replacement?.product.includes('RX 6600'))
  )
  check('RTX 3070: nessuna versione consigliata', recommendVersion(rtx) === null)

  const haswell = baseProfile({
    cpuModel: 'Intel(R) Core(TM) i5-4590 CPU @ 3.30GHz',
    generation: 4,
    gpus: [{ vendor: 'Intel', model: 'Intel HD Graphics 4600', pnpId: '8086:0412', vramGb: null, driver: 'i915', integrated: true }]
  })
  haswell.cpu.family = 'Intel Core i5'
  const haswellRecommendation = recommendVersion(haswell)
  check(
    'Haswell + HD 4600: consiglia Big Sur o precedente',
    Boolean(haswellRecommendation && ['bigsur', 'catalina', 'mojave', 'highsierra'].includes(haswellRecommendation.id)),
    haswellRecommendation?.id
  )
  check('Haswell: Sonoma bloccata dalla GPU', evaluate(haswell, 'sonoma').blockers > 0)

  const laptop = baseProfile({
    cpuModel: 'Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz',
    generation: 8,
    laptop: true,
    network: [network({ kind: 'wifi', vendor: 'Intel', model: 'Wireless-AC 8265', pnpId: '8086:24fd' })]
  })
  laptop.cpu.family = 'Intel Core i5'
  const laptopModules = planModules(laptop, releaseById('sonoma')!)
  check(
    'Portatile: SMCBatteryManager incluso',
    laptopModules.some((module) => module.name === 'SMCBatteryManager.kext')
  )
  check('Portatile: AirportItlwm incluso', laptopModules.some((module) => module.name === 'AirportItlwm.kext'))
  check('Portatile: niente SMCSuperIO', !laptopModules.some((module) => module.name === 'SMCSuperIO.kext'))

  const missingAvx = baseProfile({ flags: ['sse4_2'] })
  check('Senza AVX2: Monterey bloccato', evaluate(missingAvx, 'monterey').blockers > 0)
  check('Senza AVX2: Big Sur consentito', evaluate(missingAvx, 'bigsur').blockers === 0)

  const samsung = baseProfile({
    storage: [
      {
        device: '/dev/nvme0n1',
        model: 'Samsung PM981 NVMe 512GB',
        sizeGb: 512,
        bus: 'nvme',
        removable: false,
        rotational: false,
        mountpoints: ['/']
      }
    ]
  })
  check(
    'NVMe PM981: avviso con ricambio',
    evaluate(samsung, 'sonoma').issues.some((issue) => issue.id === 'storage-samsung-oem')
  )

  console.log('\n== Moduli e config.plist')
  const ctx = buildContext(laptop, releaseById('sonoma')!)
  check('Contesto: Wi-Fi Intel riconosciuto', ctx.intelWifi)
  const modules = applicableModules(coffee, releaseById('sonoma')!)
  check('Moduli applicabili non vuoti', modules.length > 3)
  check(
    'Lilu pianificato per primo',
    planModules(coffee, releaseById('sonoma')!)[0]?.name === 'Lilu.kext'
  )

  const configInput = {
    profile: baseProfile({
      gpus: [{ vendor: 'AMD', model: 'AMD Radeon RX 6600', pnpId: '1002:73ff', vramGb: 8, driver: 'amdgpu', integrated: false }]
    }),
    release: releaseById('sonoma')!,
    kexts: [
      { name: 'Lilu.kext', bundleId: 'as.vit9696.Lilu', executablePath: 'Contents/MacOS/Lilu' },
      { name: 'VirtualSMC.kext', bundleId: 'as.vit9696.VirtualSMC', executablePath: 'Contents/MacOS/VirtualSMC' },
      { name: 'WhateverGreen.kext', bundleId: 'as.vit9696.WhateverGreen', executablePath: 'Contents/MacOS/WhateverGreen' }
    ],
    drivers: ['OpenRuntime.efi', 'HfsPlus.efi'],
    ssdts: ['SSDT-PLUG', 'SSDT-EC-USBX'],
    tools: ['OpenShell.efi'],
    serial: { model: 'iMac19,1', serial: 'C02TEST00001', mlb: 'C02TEST0000000001', uuid: '11111111-2222-3333-4444-555555555555' },
    bootArgs: [],
    openCoreVersion: '1.0.8',
    laptop: false
  }
  const generated = buildOpenCoreConfig(configInput)
  const kernelAdd = plistGet(generated.config as never, 'Kernel.Add')
  check('config: tre kext nel Kernel.Add', Array.isArray(kernelAdd) && kernelAdd.length === 3)
  check('config: SMBIOS iMac19,1', plistString(generated.config as never, 'PlatformInfo.Generic.SystemProductName') === 'iMac19,1')
  check('config: driver OpenRuntime presente', Array.isArray(plistGet(generated.config as never, 'UEFI.Drivers')))
  check('config: agdpmod=pikera per Navi', generated.bootArgs.includes('agdpmod=pikera'))
  check('config: ACPI con due SSDT', Array.isArray(plistGet(generated.config as never, 'ACPI.Add')) && (plistGet(generated.config as never, 'ACPI.Add') as unknown[]).length === 2)
  check('config: boot-args in NVRAM', plistString(generated.config as never, 'NVRAM.Add.7C436110-AB2A-4BBB-A880-FE41995C9F82.boot-args').includes('-v'))
  check(
    'config: panic salvato su ESP (ApplePanic)',
    plistGet(generated.config as never, 'Misc.Debug.ApplePanic') === true
  )
  check(
    'config: log OpenCore su file (Target 67)',
    plistGet(generated.config as never, 'Misc.Debug.Target') === 67
  )
  check(
    'config: elenco kext nel panic log (PanicNoKextDump NO)',
    plistGet(generated.config as never, 'Kernel.Quirks.PanicNoKextDump') === false
  )

  const amdCtx = buildContext(rtx, releaseById('sonoma')!)
  check('AMD: modulo SMCAMDProcessor pianificato', applicableModules(rtx, releaseById('sonoma')!).some((entry) => entry.def.id === 'smcamdprocessor'))
  check('AMD: contesto riconosciuto', amdCtx.amd)

  console.log('\n== Diagnostica panic')
  const panicText = [
    'panic(cpu 2 caller 0xffffff8012a3b4c5): Kernel trap at 0xffffff8012a3b4c5',
    'Darwin Kernel Version 23.6.0: Mon Jul 29 21:14:29 PDT 2024; root:xnu-10063.141.2~1/RELEASE_X86_64',
    'Kernel Extensions in backtrace:',
    '         as.vit9696.Lilu(1.6.8)[A1B2C3D4-0000-1111-2222-333344445555]@0xffffff7f9a3c0000->0xffffff7f9a3e2fff',
    '         com.apple.driver.AppleACPIPlatform(6.1)[11112222-3333-4444-5555-666677778888]@0xffffff8013a00000->0xffffff8013b4ffff',
    'Panicked task 0xffffff950a1b2000: 234 pages, 6 threads: pid 1: launchd'
  ].join('\n')
  const analysis = analyzePanicText(panicText, 'panic-2026-12-04-184210.txt')
  check('panic: riga panic letta', analysis.panicLine?.startsWith('panic(cpu 2') === true)
  check('panic: versione kernel', analysis.kernelVersion?.includes('23.6.0') === true)
  check('panic: kext nello stack', analysis.backtrace.some((kext) => kext.includes('AppleACPIPlatform')))
  check('panic: causa ACPI individuata', analysis.findings.some((finding) => finding.id === 'acpi-platform'))
  check('panic: data dal nome file', analysis.takenAt === '2026-12-04T18:42:10')
  const panicOverrides = overridesFromPanic(analysis)
  check('panic: correzione DisableIoMapper proposta', panicOverrides.kernelQuirks?.DisableIoMapper === true)
  const unknownPanic = analyzePanicText('nessun panic qui', 'panic-2026-01-01-000000.txt')
  check('panic: file senza panic segnalato', unknownPanic.confidence === 'bassa' && unknownPanic.findings[0]?.id === 'unknown')

  console.log('\n== Moduli extra e installer locale')
  const broadcom = baseProfile({
    network: [network({ kind: 'wifi', vendor: 'Broadcom', model: 'BCM94360CS2' }), network({})]
  })
  check(
    'moduli: AirportBrcmFixup per Wi-Fi Broadcom',
    applicableModules(broadcom, releaseById('sonoma')!).some((entry) => entry.def.id === 'airportbrcmfixup')
  )
  check(
    'moduli: RadeonSensor per GPU AMD',
    applicableModules(coffee, releaseById('sonoma')!).some((entry) => entry.def.id === 'radeonsensor')
  )
  check(
    'moduli: SMCLightSensor e card reader sul portatile',
    applicableModules(laptop, releaseById('sonoma')!).some((entry) => entry.kexts.includes('SMCLightSensor.kext')) &&
      applicableModules(laptop, releaseById('sonoma')!).some((entry) => entry.def.id === 'realtekcardreader')
  )
  check(
    'moduli: Wi-Fi Intel usa itlwm su Sequoia',
    applicableModules(
      baseProfile({ network: [network({ kind: 'wifi', vendor: 'Intel', model: 'Wi-Fi 6 AX200' }), network({})] }),
      releaseById('sequoia')!
    ).some((entry) => entry.kexts.includes('itlwm.kext'))
  )

  const localRoot = await mkdtemp(join(tmpdir(), 'hackforge-local-'))
  try {
    const appPath = join(localRoot, 'Install macOS Sonoma.app')
    await mkdir(appPath, { recursive: true })
    const local = await inspectLocalInstaller(appPath)
    check('installer locale: engine local', local.engine === 'local' && local.localPath === appPath)
    check('installer locale: versione dal nome', local.detectedVersion === 'macOS Sonoma 14')
    const tinyPath = join(localRoot, 'macOS.iso')
    await writeFile(tinyPath, 'finto')
    let rejected = false
    try {
      await inspectLocalInstaller(tinyPath)
    } catch {
      rejected = true
    }
    check('installer locale: file troppo piccolo rifiutato', rejected)
  } finally {
    await rm(localRoot, { recursive: true, force: true })
  }
}

class FixtureProvider implements ModuleProvider {
  constructor(private readonly root: string) {}

  async ensureOpenCore(): Promise<{ ok: boolean; version: string | null; root: string | null; archive: string | null; cached: boolean }> {
    return { ok: true, version: '1.0.8-fixture', root: this.root, archive: null, cached: true }
  }

  async ensureModule(def: { id: string; kexts: { name: string }[] }): Promise<ModuleResult> {
    const kexts = []
    for (const kext of def.kexts) {
      const path = join(this.root, 'fixture-kexts', kext.name)
      await mkdir(join(path, 'Contents', 'MacOS'), { recursive: true })
      const executable = kext.name.replace(/\.kext$/, '')
      const bundleId = kext.name === 'Lilu.kext' ? 'as.vit9696.Lilu' : kext.name === 'VirtualSMC.kext' ? 'as.vit9696.VirtualSMC' : `dev.hackforge.${executable}`
      await writeFile(
        join(path, 'Contents', 'Info.plist'),
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${bundleId}</string>
<key>CFBundleExecutable</key><string>${executable}</string>
</dict></plist>`
      )
      await writeFile(join(path, 'Contents', 'MacOS', executable), 'fixture')
      kexts.push({ name: kext.name, path })
    }
    return { ok: true, id: def.id, release: 'fixture', kexts, cached: true }
  }

  async ensureRawFile(): Promise<string | null> {
    const path = join(this.root, 'fixture-HfsPlus.efi')
    await writeFile(path, 'fixture')
    return path
  }
}

async function buildFixtureTest(): Promise<void> {
  console.log('\n== Assemblaggio EFI (fixture)')
  const root = await mkdtemp(join(tmpdir(), 'hackforge-selftest-'))
  try {
    const oc = join(root, 'opencore')
    const files = [
      'X64/EFI/BOOT/BOOTx64.efi',
      'X64/EFI/OC/OpenCore.efi',
      'X64/EFI/OC/Drivers/OpenRuntime.efi',
      'X64/EFI/OC/Drivers/ResetNvramEntry.efi',
      'X64/EFI/OC/Tools/OpenShell.efi',
      'Docs/AcpiSamples/Binaries/SSDT-PLUG.aml',
      'Docs/AcpiSamples/Binaries/SSDT-EC.aml',
      'Docs/AcpiSamples/Binaries/SSDT-EC-USBX.aml',
      'Docs/AcpiSamples/Binaries/SSDT-SBUS-MCHC.aml',
      'Docs/AcpiSamples/Binaries/SSDT-PMC.aml',
      'Docs/AcpiSamples/Binaries/SSDT-AWAC-DISABLE.aml',
      'Docs/AcpiSamples/Binaries/SSDT-PNLF.aml'
    ]
    for (const file of files) {
      const path = join(oc, file)
      await mkdir(join(path, '..'), { recursive: true })
      await writeFile(path, 'fixture')
    }

    const workspace = join(root, 'build')
    const profile = baseProfile({})
    const result = await buildEfi({
      profile,
      release: releaseById('sonoma')!,
      workspace,
      provider: new FixtureProvider(oc),
      cacheDir: join(workspace, 'cache'),
      log: () => undefined
    })

    const status = (id: string): BuildCheck['status'] | 'missing' =>
      result.checks.find((item) => item.id === id)?.status ?? 'missing'

    check('EFI: BOOTx64.efi copiato', await readFile(join(result.efiPath, 'BOOT', 'BOOTx64.efi'), 'utf8') === 'fixture')
    check('EFI: config.plist generato', Boolean(result.configPath))
    check('EFI: plist rileggibile', status('config-parse') === 'pass')
    check('EFI: struttura completa', status('efi-tree') === 'pass')
    check('EFI: driver presenti', status('drivers') === 'pass')
    check('EFI: kext copiati', status('kexts') === 'pass', result.checks.find((item) => item.id === 'kexts')?.detail)
    check('EFI: dipendenze risolte', status('kext-dependencies') === 'pass')
    check('EFI: ACPI copiato', status('acpi') === 'pass')
    check('EFI: kext nei Kernel.Add', result.kexts.length === (plistGet(parsePlist(await readFile(result.configPath!, 'utf8')), 'Kernel.Add') as unknown[]).length)
    check('EFI: OpenCore version riportata', result.openCoreVersion === '1.0.8-fixture')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function pipelineTest(): Promise<void> {
  console.log('\n== Piano dischi e istruzioni')
  const profile = baseProfile({})
  const target = {
    id: 'sda',
    device: '/dev/sda',
    model: 'Samsung SSD 860',
    sizeGb: 500,
    removable: false,
    bus: 'sata',
    mountpoints: ['/'],
    isSystem: true,
    children: [{ name: 'sda2', device: '/dev/sda2', sizeGb: 480, filesystem: 'ext4', mountpoint: '/' }]
  }
  const usb = {
    id: 'sdb',
    device: '/dev/sdb',
    model: 'SanDisk Ultra',
    sizeGb: 32,
    removable: true,
    bus: 'usb',
    mountpoints: [],
    isSystem: false,
    children: []
  }
  const plan = buildPartitionPlan(profile, {
    target,
    usb,
    macosSizeGb: 120,
    efiSizeMb: 300,
    bootMode: 'dual',
    existingOs: 'linux',
    shrinkPartition: '/dev/sda2',
    filesystem: 'ext4'
  })
  check('piano: contiene i passaggi', plan.steps.length >= 3)
  check('piano: avvisa sul backup', plan.warnings.some((warning) => /backup|irreversibile/i.test(warning)))
  check('piano: script USB con conferma FORMAT', plan.usbScript.includes('FORMAT'))
  const finalized = finalizeUsbScript(plan.usbScript, '/home/user/HackForge/sonoma/EFI', '/dev/sdb')
  check('script USB: percorso EFI iniettato', finalized.includes('/home/user/HackForge/sonoma/EFI'))
  check('script USB: dispositivo iniettato', finalized.includes('/dev/sdb'))
  check('script USB: nessun segnaposto residuo', !finalized.includes('__'))

  console.log('\n== Installer macOS')
  const recoveryDir = '/home/user/HackForge/installer/recovery-sonoma/com.apple.recovery.boot'
  const recoveryArgs = buildInstallerArgs('macrecovery', releaseById('sonoma')!, recoveryDir)
  check('installer: macrecovery usa il servizio recovery Apple', recoveryArgs.includes('download') && recoveryArgs.includes('latest'))
  check('installer: macrecovery scrive nella cartella scelta', recoveryArgs.includes(recoveryDir))
  const gibArgs = buildInstallerArgs('gibmacos', releaseById('sonoma')!, '/home/user/HackForge/installer/gibmacos-sonoma')
  check('installer: gibMacOS non interattivo', gibArgs.includes('--no-interactive') && gibArgs.includes('14'))
  check('installer: percentuale letta dall’output', parseInstallerPercent('123.4/800.0 MB |=====| 15.5% downloaded') === 16)
  check('installer: riga senza percentuale ignorata', parseInstallerPercent('Download complete!') === null)
  check(
    'installer: chunklist da 0 MB non falsa la barra',
    parseInstallerPercent('0.0/0.0 MB |==========================| 100.0% downloaded') === null
  )

  const recoveryUsb = finalizeUsbScript(plan.usbScript, '/home/user/HackForge/sonoma/EFI', '/dev/sdb', recoveryDir)
  check('script USB: recovery copiato sulla chiavetta', recoveryUsb.includes('com.apple.recovery.boot'))
  check('script USB: partizione da 4 GB con recovery', recoveryUsb.includes('PART_SIZE_MB="4096"'))
  check('script USB: percorso recovery iniettato', recoveryUsb.includes(recoveryDir))

  const powershellTemplate = [
    '$EfiSource = ""',
    '$PartSizeMB = __PART_SIZE_MB__',
    '$RecoverySource = "__RECOVERY_SRC__"',
    '[int]$DiskNumber = 0'
  ].join('\n')
  const powershellFinal = finalizeUsbScript(
    powershellTemplate,
    'C:\\Users\\test\\HackForge\\EFI',
    '2',
    'D:\\HackForge\\com.apple.recovery.boot'
  )
  check(
    'script USB Windows: dimensione, disco e recovery iniettati',
    powershellFinal.includes('$PartSizeMB = 4096') &&
      powershellFinal.includes('[int]$DiskNumber = 2') &&
      powershellFinal.includes('D:\\\\HackForge\\\\com.apple.recovery.boot') &&
      !powershellFinal.includes('__')
  )

  const report = evaluate(profile, 'sonoma')
  const instructions = buildInstructions({
    profile,
    release: releaseById('sonoma')!,
    report,
    openCoreVersion: '1.0.8',
    efiPath: '/home/user/HackForge/sonoma/EFI',
    kexts: ['Lilu.kext', 'VirtualSMC.kext'],
    drivers: ['OpenRuntime.efi'],
    ssdts: ['SSDT-PLUG'],
    checks: [],
    serial: { model: 'iMac19,1', serial: 'C02TEST00001', mlb: 'C02TEST0000000001', uuid: 'uuid' },
    bootArgs: '-v keepsyms=1',
    notes: [],
    usbDevice: '/dev/sdb',
    configSha256: 'abc123'
  })
  check('istruzioni: comando diskutil mount', instructions.includes('diskutil mount disk3s1'))
  check('istruzioni: copia della EFI', instructions.includes('cp -R'))
  check('istruzioni: seriale riportato', instructions.includes('C02TEST00001'))
  check('istruzioni: avvisi compatibilità', instructions.includes('AVVISI DI COMPATIBILITÀ'))
  check('istruzioni: sezione panic e log', instructions.includes('PANIC E LOG DI DIAGNOSTICA'))
  check('istruzioni: nomi dei file di log', instructions.includes('panic-AAAA-MM-GG-HHMMSS.txt') && instructions.includes('opencore-AAAA-MM-GG-HHMMSS.txt'))
  check('istruzioni: nessun installer ancora segnalato', instructions.includes('Nessun installer scaricato'))

  const instructionsWithRecovery = buildInstructions({
    profile,
    release: releaseById('sonoma')!,
    report,
    openCoreVersion: '1.0.8',
    efiPath: '/home/user/HackForge/sonoma/EFI',
    kexts: ['Lilu.kext'],
    drivers: ['OpenRuntime.efi'],
    ssdts: ['SSDT-PLUG'],
    checks: [],
    serial: { model: 'iMac19,1', serial: 'C02TEST00001', mlb: 'C02TEST0000000001', uuid: 'uuid' },
    bootArgs: '-v keepsyms=1',
    notes: [],
    usbDevice: '/dev/sdb',
    configSha256: 'abc123',
    installer: {
      engine: 'macrecovery',
      outputDir: recoveryDir,
      recoveryDir,
      artifacts: ['BaseSystem.dmg', 'BaseSystem.chunklist']
    }
  })
  check('istruzioni: recovery citato con percorso', instructionsWithRecovery.includes(recoveryDir))
  check('istruzioni: avvio macOS Base System', instructionsWithRecovery.includes('macOS Base System'))
  check('istruzioni: comando copia recovery', instructionsWithRecovery.includes('cp -R'))

  const instructionsWithInstaller = buildInstructions({
    profile,
    release: releaseById('sonoma')!,
    report,
    openCoreVersion: '1.0.8',
    efiPath: '/home/user/HackForge/sonoma/EFI',
    kexts: ['Lilu.kext'],
    drivers: ['OpenRuntime.efi'],
    ssdts: ['SSDT-PLUG'],
    checks: [],
    serial: { model: 'iMac19,1', serial: 'C02TEST00001', mlb: 'C02TEST0000000001', uuid: 'uuid' },
    bootArgs: '-v keepsyms=1',
    notes: [],
    usbDevice: null,
    configSha256: 'abc123',
    installer: {
      engine: 'gibmacos',
      outputDir: '/home/user/HackForge/installer/gibmacos-sonoma',
      recoveryDir: null,
      artifacts: ['InstallAssistant.pkg']
    }
  })
  check('istruzioni: gibMacOS cita InstallAssistant.pkg', instructionsWithInstaller.includes('InstallAssistant.pkg'))
  check('istruzioni: gibMacOS chiede createinstallmedia', instructionsWithInstaller.includes('createinstallmedia'))

  console.log('\n== Database SQLite')
  const dir = await mkdtemp(join(tmpdir(), 'hackforge-db-'))
  const wasmPath = join(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm')
  try {
    const store = await Store.open({ file: join(dir, 'test.db'), wasmPath })
    const machine = await store.upsertMachine(profile)
    const same = await store.upsertMachine(profile)
    check('db: fingerprint univoco', machine.id === same.id)
    const build = await store.recordBuild({
      machineId: machine.id,
      macosVersion: 'sonoma',
      macosName: 'macOS Sonoma 14',
      openCoreVersion: '1.0.8',
      efiPath: '/tmp/EFI',
      instructionsPath: '/tmp/istruzioni.txt',
      kexts: ['Lilu.kext', 'VirtualSMC.kext'],
      checks: [],
      status: 'ready'
    })
    check('db: build registrata', store.getBuild(build.id)?.kexts.length === 2)
    check('db: macchina elencata', store.listMachines().length === 1)
    check('db: build più recente per fingerprint', store.latestBuildForFingerprint(profile.fingerprint)?.id === build.id)
    check('db: cronologia per macchina', store.getMachine(machine.id).builds.length === 1)
    store.close()

    const reopened = await Store.open({ file: join(dir, 'test.db'), wasmPath })
    check('db: persistenza su disco', reopened.listMachines().length === 1)
    check('db: build sopravvive alla riapertura', reopened.getMachine(machine.id).builds.length === 1)
    reopened.close()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function networkTest(): Promise<void> {
  console.log('\n== Build reale (OpenCore + kext da GitHub, ocvalidate)')
  const root = await mkdtemp(join(tmpdir(), 'hackforge-network-'))
  try {
    const cacheDir = process.env.HACKFORGE_SELFTEST_CACHE ?? join(root, 'cache')
    const provider = new GithubProvider({ cacheDir })
    const result = await buildEfi({
      profile: baseProfile({}),
      release: releaseById('sonoma')!,
      workspace: join(root, 'build'),
      provider,
      cacheDir,
      log: (level, message) => console.log(`  [${level}] ${message}`)
    })

    const validation = result.checks.find((item) => item.id === 'ocvalidate')
    const kexts = result.checks.find((item) => item.id === 'kexts')
    check('rete: OpenCore scaricato', Boolean(result.openCoreVersion))
    check('rete: kext scaricati', kexts?.status === 'pass', kexts?.detail)
    check('rete: ocvalidate senza errori', validation?.status === 'pass', validation?.detail)
    check('rete: config generato', Boolean(result.configPath))

    if (result.configPath && validation?.status !== 'pass') {
      const tool = join(
        join(root, 'build'),
        '.hackforge',
        'tools',
        process.platform === 'win32' ? 'ocvalidate.exe' : process.platform === 'linux' ? 'ocvalidate.linux' : 'ocvalidate'
      )
      if (existsSync(tool)) {
        const { run } = await import('../electron/util/exec')
        const output = await run(tool, [result.configPath], 30_000)
        console.log('\n--- ocvalidate (output completo) ---\n' + format('%s', output.stdout) + output.stderr)
      }
    }
    if (!result.ok) {
      console.log('\nControlli falliti:')
      for (const item of result.checks.filter((entry) => entry.status === 'fail')) {
        console.log(`  - ${item.label}: ${item.detail}`)
      }
    }

    console.log('\n== CPU AMD: patch Vanilla scaricate e validate')
    const amdProfile = baseProfile({})
    amdProfile.cpu = {
      ...amdProfile.cpu,
      vendor: 'AuthenticAMD',
      model: 'AMD Ryzen 5 5600X 6-Core Processor',
      family: 'AMD',
      cores: 6,
      threads: 12
    }
    const amdResult = await buildEfi({
      profile: amdProfile,
      release: releaseById('sonoma')!,
      workspace: join(root, 'amd'),
      provider,
      cacheDir,
      log: (level, message) => console.log(`  [${level}] ${message}`)
    })
    const amdCheck = amdResult.checks.find((item) => item.id === 'amd-patches')
    check('rete: patch AMD Vanilla incluse', amdCheck?.status === 'pass', amdCheck?.detail)
    const amdValidation = amdResult.checks.find((item) => item.id === 'ocvalidate')
    check('rete: ocvalidate accetta il config AMD', amdValidation?.status === 'pass', amdValidation?.detail)
    if (amdResult.configPath) {
      const amdConfig = parsePlist(await readFile(amdResult.configPath, 'utf8'))
      const amdPatches = plistGet(amdConfig, 'Kernel.Patch')
      const corePatch = Array.isArray(amdPatches)
        ? (amdPatches as { Comment?: string; Replace?: { __data?: string } }[]).find((patch) =>
            /cpuid_cores_per_package/i.test(patch.Comment ?? '')
          )
        : undefined
      check(
        'rete: core count 6 scritto nella patch cpuid',
        corePatch?.Replace?.__data?.slice(2, 4) === '06',
        corePatch?.Replace?.__data
      )
    }

    console.log('\n== Tool installer (macrecovery / gibMacOS)')
    const installer = await installerEnv(join(root, 'builds'))
    check('rete: Python 3 rilevato per i tool installer', installer.python.available, installer.python.hint)
    const macrecovery = await ensureMacrecovery(cacheDir, (message) => console.log(`  ${message}`))
    check('rete: macrecovery.py disponibile', existsSync(macrecovery))
    const gibmacos = await ensureGibMacOS(cacheDir, (message) => console.log(`  ${message}`))
    check('rete: gibMacOS disponibile', existsSync(gibmacos))

    const pythonParts = installer.python.command?.split(' ') ?? []
    const pythonCommand = pythonParts[0]
    if (pythonCommand) {
      const { run } = await import('../electron/util/exec')
      const pythonPrefix = pythonParts.slice(1)
      const macrecoveryHelp = await run(pythonCommand, [...pythonPrefix, macrecovery, '--help'], 30_000)
      check(
        'rete: macrecovery.py eseguibile',
        macrecoveryHelp.code === 0 && macrecoveryHelp.stdout.includes('board-id'),
        macrecoveryHelp.stderr.slice(0, 200)
      )
      const gibList = await run(
        pythonCommand,
        [...pythonPrefix, gibmacos, '-v', '15', '-i', '--no-interactive'],
        180_000
      )
      check(
        'rete: gibMacOS elenca i pacchetti della versione',
        gibList.code === 0 && /InstallAssistant\.pkg|MajorOSInfo\.pkg/.test(gibList.stdout),
        gibList.stderr.slice(0, 200)
      )
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  console.log('HackForge self-test')
  await fixturesTest()
  await buildFixtureTest()
  await pipelineTest()
  if (process.argv.includes('--network')) {
    await networkTest()
  }
  console.log(`\n${passes} passati, ${failures} falliti`)
  process.exitCode = failures === 0 ? 0 : 1
}

void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
