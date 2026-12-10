/**
 * Audit di generazione sulle combinazioni di docs/matrici-test.md.
 * Non tocca dischi e non scarica nulla: costruisce i profili, li passa al motore di
 * compatibilità e al generatore di config.plist, poi segnala i rischi di kernel panic.
 *
 *   npx tsx scripts/matrix-audit.ts
 */
import type { HardwareProfile, NetInfo } from '../shared/types'
import { evaluate } from '../electron/compat/engine'
import { releaseById } from '../electron/compat/releases'
import { applicableModules } from '../electron/modules/catalog'
import { buildOpenCoreConfig, planPlatform } from '../electron/opencore/config'
import { patchesFromCacheSync } from '../electron/opencore/amdPatches'
import { plistGet } from '../electron/util/plist'

interface Combo {
  name: string
  profile: HardwareProfile
  release: string
  /** Patch kernel AMD attese a mano: il generatore non le produce. */
  needsAmdPatches?: boolean
}

const W = (model: string): NetInfo => ({ kind: 'wifi', vendor: 'Intel', model, pnpId: '', driver: '' })
const E = (model: string): NetInfo => ({ kind: 'ethernet', vendor: 'Intel', model, pnpId: '', driver: '' })

function profile(input: {
  cpu: string
  vendor: string
  gen: number | null
  board: string
  gpus: { model: string; vendor: string; integrated: boolean }[]
  net: NetInfo[]
  audio: string
  storage?: string
  laptop?: boolean
  secureBoot?: boolean
}): HardwareProfile {
  return {
    os: 'linux',
    collectedAt: new Date().toISOString(),
    cpu: {
      vendor: input.vendor,
      model: input.cpu,
      family: input.vendor.includes('AMD') ? 'AMD' : 'Intel Core',
      generation: input.gen,
      cores: 6,
      threads: 12,
      arch: 'x64',
      flags: ['sse4_2', 'avx2']
    },
    board: {
      vendor: 'Test',
      model: input.board,
      productName: input.board,
      biosVendor: 'AMI',
      biosVersion: '1.0',
      biosDate: '2024-01-01'
    },
    firmware: { mode: 'uefi', secureBoot: input.secureBoot ?? false },
    memoryGb: 16,
    gpus: input.gpus.map((gpu, index) => ({
      vendor: gpu.vendor,
      model: gpu.model,
      pnpId: `0000:00:0${index}.0`,
      vramGb: gpu.integrated ? null : 8,
      driver: '',
      integrated: gpu.integrated
    })),
    storage: [
      {
        device: '/dev/nvme0n1',
        model: input.storage ?? 'Samsung SSD 970 EVO 1TB',
        sizeGb: 931,
        bus: 'nvme',
        removable: false,
        rotational: false,
        mountpoints: ['/']
      }
    ],
    network: input.net,
    audio: [{ vendor: 'Realtek', model: input.audio, pnpId: '' }],
    usbControllers: [],
    laptop: input.laptop ?? false,
    fingerprint: `matrix-${input.cpu}`,
    label: input.board,
    warnings: [],
    sources: {}
  }
}

const combos: Combo[] = [
  {
    name: '1 · i5-10400 + B460 + RX 6600',
    release: 'sequoia',
    profile: profile({
      cpu: 'Intel(R) Core(TM) i5-10400 CPU @ 2.90GHz',
      vendor: 'GenuineIntel',
      gen: 10,
      board: 'B460M MORTAR',
      gpus: [
        { model: 'UHD Graphics 630', vendor: 'Intel', integrated: true },
        { model: 'AMD Radeon RX 6600', vendor: 'AMD', integrated: false }
      ],
      net: [E('I219-V'), W('Wi-Fi 6 AX200')],
      audio: 'ALC1200'
    })
  },
  {
    name: '2 · i7-9700K + Z390 + RX 580',
    release: 'sonoma',
    profile: profile({
      cpu: 'Intel(R) Core(TM) i7-9700K CPU @ 3.60GHz',
      vendor: 'GenuineIntel',
      gen: 9,
      board: 'Z390-E GAMING',
      gpus: [{ model: 'AMD Radeon RX 580', vendor: 'AMD', integrated: false }],
      net: [E('I219-V')],
      audio: 'ALC892'
    })
  },
  {
    name: '3 · i5-6500 + B150 + RX 570',
    release: 'ventura',
    profile: profile({
      cpu: 'Intel(R) Core(TM) i5-6500 CPU @ 3.20GHz',
      vendor: 'GenuineIntel',
      gen: 6,
      board: 'B150M PRO',
      gpus: [{ model: 'AMD Radeon RX 570', vendor: 'AMD', integrated: false }],
      net: [E('I219-V')],
      audio: 'ALC887'
    })
  },
  {
    name: '4 · i7-12700K + B660 + RX 6800',
    release: 'sequoia',
    profile: profile({
      cpu: '12th Gen Intel(R) Core(TM) i7-12700K',
      vendor: 'GenuineIntel',
      gen: 12,
      board: 'B660M DS3H',
      gpus: [
        { model: 'UHD Graphics 770', vendor: 'Intel', integrated: true },
        { model: 'AMD Radeon RX 6800', vendor: 'AMD', integrated: false }
      ],
      net: [E('I225-V')],
      audio: 'ALC1220'
    })
  },
  {
    name: '5 · Ryzen 5 5600X + B550 + RX 6600',
    release: 'sonoma',
    needsAmdPatches: true,
    profile: profile({
      cpu: 'AMD Ryzen 5 5600X 6-Core Processor',
      vendor: 'AuthenticAMD',
      gen: null,
      board: 'B550M PRO-VDH',
      gpus: [{ model: 'AMD Radeon RX 6600', vendor: 'AMD', integrated: false }],
      net: [E('RTL8125'), W('Wi-Fi 6 AX200')],
      audio: 'ALC1200'
    })
  },
  {
    name: '6 · i7-10510U portatile + UHD 620',
    release: 'sonoma',
    profile: profile({
      cpu: 'Intel(R) Core(TM) i7-10510U CPU @ 1.80GHz',
      vendor: 'GenuineIntel',
      gen: 10,
      board: 'ThinkPad T490',
      gpus: [{ model: 'UHD Graphics 620', vendor: 'Intel', integrated: true }],
      net: [E('I219-V'), W('Intel Wi-Fi 6 AX201'), { kind: 'bluetooth', vendor: 'Intel', model: 'AX201 BT', pnpId: '', driver: '' }],
      audio: 'ALC257',
      laptop: true
    })
  },
  {
    name: '7 · i7-4790K + Z97 + RX 580',
    release: 'ventura',
    profile: profile({
      cpu: 'Intel(R) Core(TM) i7-4790K CPU @ 4.00GHz',
      vendor: 'GenuineIntel',
      gen: 4,
      board: 'Z97-A',
      gpus: [{ model: 'AMD Radeon RX 580', vendor: 'AMD', integrated: false }],
      net: [E('I217-V')],
      audio: 'ALC1150'
    })
  },
  {
    name: '8 · Xeon E5-2680 v3 + X99 + RX 580',
    release: 'ventura',
    profile: profile({
      cpu: 'Intel(R) Xeon(R) CPU E5-2680 v3 @ 2.50GHz',
      vendor: 'GenuineIntel',
      gen: 5,
      board: 'X99-A II',
      gpus: [{ model: 'AMD Radeon RX 580', vendor: 'AMD', integrated: false }],
      net: [E('I218-V')],
      audio: 'ALC1150'
    })
  },
  {
    name: '9 · FX-8350 + 990FX + RX 570',
    release: 'bigsur',
    needsAmdPatches: true,
    profile: profile({
      cpu: 'AMD FX(tm)-8350 Eight-Core Processor',
      vendor: 'AuthenticAMD',
      gen: null,
      board: '990FXA-UD3',
      gpus: [{ model: 'AMD Radeon RX 570', vendor: 'AMD', integrated: false }],
      net: [E('RTL8111')],
      audio: 'ALC889'
    })
  },
  {
    name: '10 · i5-8400 + B360 + GTX 1660',
    release: 'sonoma',
    profile: profile({
      cpu: 'Intel(R) Core(TM) i5-8400 CPU @ 2.80GHz',
      vendor: 'GenuineIntel',
      gen: 8,
      board: 'B360M DS3H',
      gpus: [
        { model: 'UHD Graphics 630', vendor: 'Intel', integrated: true },
        { model: 'NVIDIA GeForce GTX 1660', vendor: 'NVIDIA', integrated: false }
      ],
      net: [E('I219-V')],
      audio: 'ALC892',
      secureBoot: true
    })
  }
]

interface Finding {
  level: 'panic' | 'warn'
  text: string
}

let problems = 0
const AMD_CACHE = process.env.HACKFORGE_AMD_CACHE ?? '/tmp/hackforge-cache'

for (const combo of combos) {
  const release = releaseById(combo.release)
  if (!release) {
    console.log(`${combo.name}: release sconosciuta ${combo.release}`)
    continue
  }
  const report = evaluate(combo.profile, release.id)
  const kexts = applicableModules(combo.profile, release).flatMap((entry) =>
    entry.kexts.map((name) => ({ name, bundleId: `dev.hackforge.${name}`, executablePath: '' }))
  )
  const planned = planPlatform(combo.profile, release)
  // Patch AMD: lette dalla cache scritta dal self-test --network (nessuna rete qui).
  const kernelPatches = combo.needsAmdPatches
    ? patchesFromCacheSync(AMD_CACHE, combo.profile.cpu.cores)
    : []
  const generated = buildOpenCoreConfig({
    profile: combo.profile,
    release,
    kexts,
    drivers: ['OpenRuntime.efi', 'HfsPlus.efi'],
    ssdts: planned.ssdts,
    tools: [],
    serial: { model: planned.smbiosModel, serial: 'C02TEST00001', mlb: 'C02TEST0000000001', uuid: 'uuid' },
    bootArgs: [],
    openCoreVersion: '1.0.8',
    laptop: combo.profile.laptop,
    kernelPatches
  })
  const config = generated.config as never
  const patches = plistGet(config, 'Kernel.Patch')
  const patchCount = Array.isArray(patches) ? patches.length : 0
  const findings: Finding[] = []

  // Diagnostica: deve valere per ogni combinazione, altrimenti non possiamo leggere un panic.
  if (plistGet(config, 'Misc.Debug.ApplePanic') !== true) findings.push({ level: 'panic', text: 'ApplePanic non attivo' })
  if (plistGet(config, 'Misc.Debug.Target') !== 67) findings.push({ level: 'panic', text: 'Target diverso da 67: nessun log su file' })
  if (plistGet(config, 'Kernel.Quirks.PanicNoKextDump') !== false) findings.push({ level: 'panic', text: 'PanicNoKextDump attivo: panic senza elenco kext' })
  if (!generated.bootArgs.includes('keepsyms=1')) findings.push({ level: 'panic', text: 'manca keepsyms=1: stack trace senza simboli' })

  if (combo.needsAmdPatches && patchCount === 0) {
    findings.push({
      level: 'panic',
      text: `CPU AMD senza Kernel.Patch: patch non trovate in ${AMD_CACHE}. Esegui prima \`npx tsx scripts/selftest.ts --network\` (le scarica e le mette in cache), altrimenti la EFI va in early boot failure`
    })
  }
  if (report.blockers > 0 && !combo.needsAmdPatches) {
    findings.push({ level: 'panic', text: `${report.blockers} bloccanti: la build viene rifiutata senza deroga` })
  }
  const navi = combo.profile.gpus.some((gpu) => /rx\s*(5[5-7]\d\d|6[6-9]\d\d)/i.test(gpu.model))
  if (navi && !generated.bootArgs.includes('agdpmod=pikera')) {
    findings.push({ level: 'warn', text: 'GPU Navi senza agdpmod=pikera: rischio schermo nero' })
  }
  const intelGpu = combo.profile.gpus.find((gpu) => /intel|uhd|hd graphics/i.test(gpu.model))
  if (combo.profile.cpu.generation !== null && combo.profile.cpu.generation >= 11 && intelGpu && !combo.profile.gpus.some((gpu) => !gpu.integrated)) {
    findings.push({ level: 'panic', text: 'iGPU non supportata senza GPU dedicata' })
  }
  const nvidia = combo.profile.gpus.find((gpu) => /nvidia|geforce/i.test(gpu.model))
  if (nvidia) {
    findings.push({ level: 'warn', text: 'GPU NVIDIA senza driver: accelerazione assente, serve una AMD compatibile' })
  }
  if (!(plistGet(config, 'ACPI.Add') as unknown[] | undefined)?.length) {
    findings.push({ level: 'panic', text: 'nessuna SSDT: CPU power management non configurato' })
  }
  if (release.ord >= 16 && plistGet(config, 'Kernel.Quirks.XhciPortLimit') === true) {
    findings.push({ level: 'warn', text: 'XhciPortLimit attivo su macOS recente: non affidabile' })
  }

  const kextNames = kexts.map((kext) => kext.name).join(', ')
  console.log(`\n${combo.name}  →  ${release.name}`)
  console.log(`  verdetto ${report.verdict} (${report.score}/100) · ${report.blockers} bloccanti · ${report.warnings} avvisi`)
  console.log(`  SMBIOS ${plistGet(config, 'PlatformInfo.Generic.SystemProductName')} · ${kexts.length} kext · patch kernel ${patchCount}`)
  console.log(`  boot-args: ${generated.bootArgs}`)
  console.log(`  kext: ${kextNames}`)
  if (findings.length === 0) {
    console.log('  nessun rischio di panic rilevato dalla generazione')
  } else {
    for (const finding of findings) {
      problems += 1
      console.log(`  ${finding.level === 'panic' ? 'PANIC' : 'warn '} ${finding.text}`)
    }
  }
}

console.log(`\n${combos.length} combinazioni, ${problems} segnalazioni`)
