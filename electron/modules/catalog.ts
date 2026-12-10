import type { HardwareProfile, ModuleKind, ModulePlanEntry } from '../../shared/types'
import type { MacOsRelease } from '../compat/releases'
import { assessGpu } from '../compat/gpu'

export interface ModuleContext {
  profile: HardwareProfile
  release: MacOsRelease
  ord: number
  amd: boolean
  laptop: boolean
  hasAmdGpu: boolean
  hasIntelGpu: boolean
  hasNvidiaGpu: boolean
  supportedGpu: boolean
  intelWifi: boolean
  broadcomWifi: boolean
  otherWifi: boolean
  intelBluetooth: boolean
  broadcomBluetooth: boolean
  intelEthernet: boolean
  realtekEthernet: boolean
  realtek8125: boolean
  atherosEthernet: boolean
  realtekAudio: boolean
  nvme: boolean
  intel: boolean
  xeon: boolean
}

export interface KextSpec {
  name: string
  reason: string
  when?: (ctx: ModuleContext) => boolean
  required?: boolean
  dependsOn?: string[]
}

export interface ModuleDef {
  id: string
  /** Nome leggibile per il piano moduli. */
  label: string
  kind: ModuleKind
  repo?: string
  /** Sottostringhe degli asset di release, in ordine di preferenza. */
  assetPatterns?: string[]
  rawUrl?: string
  kexts: KextSpec[]
  /** Modulo che non si può scaricare automaticamente. */
  manual?: { url: string; note: string }
  /** Pattern per riconoscere il kext da estrarre (di default il nome senza .kext). */
  include?: RegExp
}

export const CORE_DRIVERS: { id: string; name: string; required: boolean; source: string; reason: string }[] = [
  {
    id: 'openruntime',
    name: 'OpenRuntime.efi',
    required: true,
    source: 'OpenCorePkg',
    reason: 'Obbligatorio: gestisce runtime services e NVRAM.'
  },
  {
    id: 'hfsplus',
    name: 'HfsPlus.efi',
    required: true,
    source: 'OcBinaryData',
    reason: 'Legge i volumi HFS+ (necessario per l’installer).'
  },
  {
    id: 'resetnvram',
    name: 'ResetNvramEntry.efi',
    required: false,
    source: 'OpenCorePkg',
    reason: 'Voce “Reset NVRAM” nel picker: utile in caso di problemi.'
  }
]

export function buildContext(profile: HardwareProfile, release: MacOsRelease): ModuleContext {
  const assessments = profile.gpus.map(assessGpu)
  const net = profile.network
  const wifi = net.filter((item) => item.kind === 'wifi')
  const bt = net.filter((item) => item.kind === 'bluetooth')
  const eth = net.filter((item) => item.kind === 'ethernet')
  const wifiText = wifi.map((item) => `${item.vendor} ${item.model}`).join(' ')
  const ethText = eth.map((item) => `${item.vendor} ${item.model}`).join(' ')
  const btText = bt.map((item) => `${item.vendor} ${item.model}`).join(' ')
  const storageText = profile.storage.map((item) => `${item.bus} ${item.model}`).join(' ')

  return {
    profile,
    release,
    ord: release.ord,
    amd: /amd|authenticamd/i.test(`${profile.cpu.vendor} ${profile.cpu.model}`),
    laptop: profile.laptop,
    hasAmdGpu: assessments.some((item) => item.vendor === 'amd'),
    hasIntelGpu: assessments.some((item) => item.vendor === 'intel'),
    hasNvidiaGpu: assessments.some((item) => item.vendor === 'nvidia'),
    supportedGpu: assessments.some((item) => item.maxOrd >= release.ord && item.maxOrd > 0),
    intelWifi: /intel/i.test(wifiText),
    broadcomWifi: /broadcom|bcm/i.test(wifiText),
    otherWifi: wifi.length > 0 && !/intel|broadcom|bcm/i.test(wifiText),
    intelBluetooth: /intel/i.test(btText) || (/intel/i.test(wifiText) && bt.length === 0),
    broadcomBluetooth: /broadcom|bcm/i.test(btText) || (/broadcom|bcm/i.test(wifiText) && bt.length === 0),
    intelEthernet: /intel|i219|i225|i226|i211|i210/i.test(ethText),
    realtekEthernet: /realtek/i.test(ethText),
    realtek8125: /8125/i.test(ethText),
    atherosEthernet: /atheros|killer|e2200|e2400/i.test(ethText),
    realtekAudio: profile.audio.some((item) => /realtek/i.test(`${item.vendor} ${item.model}`)),
    nvme: /nvme/i.test(storageText),
    intel: !/amd|authenticamd/i.test(`${profile.cpu.vendor} ${profile.cpu.model}`),
    xeon: /xeon/i.test(profile.cpu.model)
  }
}

const always = (): boolean => true

export const MODULES: ModuleDef[] = [
  {
    id: 'lilu',
    label: 'Lilu',
    kind: 'kext',
    repo: 'acidanthera/Lilu',
    assetPatterns: ['release.zip'],
    kexts: [{ name: 'Lilu.kext', reason: 'Fondamenta per WhateverGreen, AppleALC e gli altri plugin.', required: true }]
  },
  {
    id: 'virtualsmc',
    label: 'VirtualSMC',
    kind: 'kext',
    repo: 'acidanthera/VirtualSMC',
    assetPatterns: ['release.zip'],
    kexts: [
      { name: 'VirtualSMC.kext', reason: 'Emula il chip SMC: necessario per avviare macOS.', required: true },
      { name: 'SMCProcessor.kext', reason: 'Sensori di temperatura e frequenza della CPU Intel.', when: (ctx) => ctx.intel },
      { name: 'SMCSuperIO.kext', reason: 'Sensori ventole e tensioni su desktop.', when: (ctx) => ctx.intel && !ctx.laptop },
      { name: 'SMCBatteryManager.kext', reason: 'Lettura batteria e ricarica sui portatili.', when: (ctx) => ctx.laptop },
      { name: 'SMCLightSensor.kext', reason: 'Sensore di luminosità ambientale dei portatili.', when: (ctx) => ctx.laptop }
    ]
  },
  {
    id: 'smcamdprocessor',
    label: 'SMCAMDProcessor',
    kind: 'kext',
    repo: 'trulyspinach/SMCAMDProcessor',
    assetPatterns: ['smcamdprocessor.kext.zip'],
    kexts: [{ name: 'SMCAMDProcessor.kext', reason: 'Sensori e gestione energia per CPU AMD.', when: (ctx) => ctx.amd }]
  },
  {
    id: 'amdryzenpowermanagement',
    label: 'AMDRyzenCPUPowerManagement',
    kind: 'kext',
    repo: 'trulyspinach/SMCAMDProcessor',
    assetPatterns: ['amdryzencpupowermanagement.kext.zip'],
    kexts: [{ name: 'AMDRyzenCPUPowerManagement.kext', reason: 'Gestione P-State per Ryzen.', when: (ctx) => ctx.amd }]
  },
  {
    id: 'whatevergreen',
    label: 'WhateverGreen',
    kind: 'kext',
    repo: 'acidanthera/WhateverGreen',
    assetPatterns: ['release.zip'],
    kexts: [
      {
        name: 'WhateverGreen.kext',
        reason: 'Patch GPU Intel e AMD: accelerazione, connettori, backlight.',
        when: (ctx) => ctx.hasIntelGpu || ctx.hasAmdGpu,
        required: true,
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'applealc',
    label: 'AppleALC',
    kind: 'kext',
    repo: 'acidanthera/AppleALC',
    assetPatterns: ['release.zip'],
    kexts: [
      {
        name: 'AppleALC.kext',
        reason: 'Audio integrato Realtek con layout-id corretto.',
        when: (ctx) => ctx.realtekAudio,
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'intelmausi',
    label: 'IntelMausi',
    kind: 'kext',
    repo: 'acidanthera/IntelMausi',
    assetPatterns: ['release.zip'],
    kexts: [{ name: 'IntelMausi.kext', reason: 'Ethernet Intel I210/I211/I218/I219.', when: (ctx) => ctx.intelEthernet }]
  },
  {
    id: 'rtl8111',
    label: 'RealtekRTL8111',
    kind: 'kext',
    repo: 'Mieze/RTL8111_driver_for_OS_X',
    assetPatterns: ['.zip'],
    kexts: [
      {
        name: 'RealtekRTL8111.kext',
        reason: 'Ethernet Realtek RTL8111/8168.',
        when: (ctx) => ctx.realtekEthernet && !ctx.realtek8125
      }
    ]
  },
  {
    id: 'lucyrtl8125',
    label: 'LucyRTL8125Ethernet',
    kind: 'kext',
    repo: 'Mieze/LucyRTL8125Ethernet',
    assetPatterns: ['.zip'],
    kexts: [{ name: 'LucyRTL8125Ethernet.kext', reason: 'Ethernet Realtek RTL8125 2.5G.', when: (ctx) => ctx.realtek8125 }]
  },
  {
    id: 'airportitlwm',
    label: 'AirportItlwm',
    kind: 'kext',
    repo: 'OpenIntelWireless/itlwm',
    assetPatterns: ['airportitlwm'],
    kexts: [
      {
        name: 'AirportItlwm.kext',
        reason: 'Wi-Fi Intel con stack Airport nativo.',
        when: (ctx) => ctx.intelWifi && Boolean(ctx.release.airportKeyword)
      }
    ]
  },
  {
    id: 'itlwm',
    label: 'itlwm',
    kind: 'kext',
    repo: 'OpenIntelWireless/itlwm',
    assetPatterns: ['itlwm_v'],
    kexts: [
      {
        name: 'itlwm.kext',
        reason: 'Wi-Fi Intel su release recenti (richiede HeliPort).',
        when: (ctx) => ctx.intelWifi && !ctx.release.airportKeyword
      }
    ]
  },
  {
    id: 'intelbluetooth',
    label: 'IntelBluetoothFirmware',
    kind: 'kext',
    repo: 'OpenIntelWireless/IntelBluetoothFirmware',
    assetPatterns: ['.zip'],
    kexts: [
      {
        name: 'IntelBluetoothFirmware.kext',
        reason: 'Firmware Bluetooth Intel.',
        when: (ctx) => ctx.intelBluetooth,
        dependsOn: ['Lilu.kext']
      },
      {
        name: 'IntelBTPatcher.kext',
        reason: 'Patch Bluetooth Intel su release recenti.',
        when: (ctx) => ctx.intelBluetooth && ctx.ord >= 18,
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'airportbrcmfixup',
    label: 'AirportBrcmFixup',
    kind: 'kext',
    repo: 'acidanthera/AirportBrcmFixup',
    assetPatterns: ['.zip'],
    kexts: [
      {
        name: 'AirportBrcmFixup.kext',
        reason: 'Wi-Fi Broadcom non nativo: country code, 5 GHz e AirDrop.',
        when: (ctx) => ctx.broadcomWifi,
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'atherose2200',
    label: 'AtherosE2200Ethernet',
    kind: 'kext',
    repo: 'Mieze/AtherosE2200Ethernet',
    assetPatterns: ['.zip'],
    kexts: [
      {
        name: 'AtherosE2200Ethernet.kext',
        reason: 'Ethernet Atheros/Killer E2200-E2500.',
        when: (ctx) => ctx.atherosEthernet
      }
    ]
  },
  {
    id: 'cputscsync',
    label: 'CpuTscSync',
    kind: 'kext',
    repo: 'acidanthera/CpuTscSync',
    assetPatterns: ['.zip'],
    kexts: [
      {
        name: 'CpuTscSync.kext',
        reason: 'Sincronizza il TSC su AMD e Xeon multi-socket: evita panic all’avvio.',
        when: (ctx) => ctx.amd || ctx.xeon,
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'featureunlock',
    label: 'FeatureUnlock',
    kind: 'kext',
    repo: 'acidanthera/FeatureUnlock',
    assetPatterns: ['.zip'],
    kexts: [
      {
        name: 'FeatureUnlock.kext',
        reason: 'Sidecar, AirPlay to Mac e Universal Control su hardware non Apple.',
        when: (ctx) => ctx.ord >= 17 && ctx.intel,
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'brightnesskeys',
    label: 'BrightnessKeys',
    kind: 'kext',
    repo: 'acidanthera/BrightnessKeys',
    assetPatterns: ['.zip'],
    kexts: [
      {
        name: 'BrightnessKeys.kext',
        reason: 'Tasti luminosità dei portatili gestiti nativamente.',
        when: (ctx) => ctx.laptop,
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'radeonsensor',
    label: 'RadeonSensor',
    kind: 'kext',
    repo: 'aluveitie/RadeonSensor',
    assetPatterns: ['.zip'],
    kexts: [
      {
        name: 'RadeonSensor.kext',
        reason: 'Temperature e sensori delle GPU AMD Radeon.',
        when: (ctx) => ctx.hasAmdGpu
      },
      {
        name: 'SMCRadeonGPU.kext',
        reason: 'Espone i sensori Radeon a VirtualSMC.',
        when: (ctx) => ctx.hasAmdGpu && !ctx.amd,
        dependsOn: ['VirtualSMC.kext']
      }
    ]
  },
  {
    id: 'realtekcardreader',
    label: 'RealtekCardReader',
    kind: 'kext',
    repo: '0xFireWolf/RealtekCardReader',
    assetPatterns: ['.zip'],
    kexts: [
      {
        name: 'RealtekCardReader.kext',
        reason: 'Lettore di schede SD Realtek dei portatili.',
        when: (ctx) => ctx.laptop
      }
    ]
  },
  {
    id: 'realtekcardreaderfriend',
    label: 'RealtekCardReaderFriend',
    kind: 'kext',
    repo: '0xFireWolf/RealtekCardReaderFriend',
    assetPatterns: ['.zip'],
    kexts: [
      {
        name: 'RealtekCardReaderFriend.kext',
        reason: 'Rende il lettore SD visibile come periferica Apple.',
        when: (ctx) => ctx.laptop,
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'brcmpatchram',
    label: 'BrcmPatchRAM',
    kind: 'kext',
    repo: 'acidanthera/BrcmPatchRAM',
    assetPatterns: ['release.zip'],
    kexts: [
      {
        name: 'BrcmPatchRAM3.kext',
        reason: 'Carica il firmware dei chip Bluetooth Broadcom.',
        when: (ctx) => ctx.broadcomBluetooth && !/94360|943602|943224/i.test(ctx.profile.network.map((n) => n.model).join(' ')),
        dependsOn: ['Lilu.kext']
      },
      { name: 'BrcmFirmwareData.kext', reason: 'Dati firmware Broadcom.', when: (ctx) => ctx.broadcomBluetooth },
      {
        name: 'BlueToolFixup.kext',
        reason: 'Fix Bluetooth su Monterey e successivi (utile anche per Intel).',
        when: (ctx) => ctx.ord >= 17 && (ctx.broadcomBluetooth || ctx.intelBluetooth),
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'nvmefix',
    label: 'NVMeFix',
    kind: 'kext',
    repo: 'acidanthera/NVMeFix',
    assetPatterns: ['release.zip'],
    kexts: [
      {
        name: 'NVMeFix.kext',
        reason: 'Gestione risparmio energetico e compatibilità NVMe.',
        when: (ctx) => ctx.nvme,
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'restrictevents',
    label: 'RestrictEvents',
    kind: 'kext',
    repo: 'acidanthera/RestrictEvents',
    assetPatterns: ['release.zip'],
    kexts: [
      {
        name: 'RestrictEvents.kext',
        reason: 'Nasconde avvisi e abilita funzioni su hardware non Apple.',
        when: always,
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'hibernationfixup',
    label: 'HibernationFixup',
    kind: 'kext',
    repo: 'acidanthera/HibernationFixup',
    assetPatterns: ['release.zip'],
    kexts: [
      {
        name: 'HibernationFixup.kext',
        reason: 'Ibernazione affidabile su portatili.',
        when: (ctx) => ctx.laptop,
        dependsOn: ['Lilu.kext']
      }
    ]
  },
  {
    id: 'ecenabler',
    label: 'ECEnabler',
    kind: 'kext',
    kexts: [
      {
        name: 'ECEnabler.kext',
        reason: 'Lettura batteria su portatili con EC a 8 bit.',
        when: (ctx) => ctx.laptop
      }
    ],
    manual: {
      url: 'https://github.com/1Revenger1/ECEnabler',
      note: 'Nessuna release precompilata: scarica il sorgente e compila il kext, oppure aggiungilo manualmente dopo l’installazione.'
    }
  },
  {
    id: 'usbtoolbox',
    label: 'USBToolBox / mappatura USB',
    kind: 'tool',
    kexts: [],
    manual: {
      url: 'https://github.com/USBToolBox/tool',
      note: 'Da Monterey in su la mappatura USB manuale è fortemente consigliata: esegui USBToolBox sul sistema di partenza e aggiungi UTBMap.kext.'
    }
  }
]

export function planModules(profile: HardwareProfile, release: MacOsRelease): ModulePlanEntry[] {
  const ctx = buildContext(profile, release)
  const entries: ModulePlanEntry[] = []

  for (const def of MODULES) {
    if (def.manual) {
      const applicable = def.id === 'ecenabler' ? ctx.laptop : def.id === 'usbtoolbox' ? ctx.ord >= 17 : false
      if (applicable) {
        entries.push({
          id: def.id,
          name: def.label,
          kind: def.kind,
          reason: def.manual.note,
          required: false,
          source: def.manual.url
        })
      }
      continue
    }
    for (const kext of def.kexts) {
      if (kext.when && !kext.when(ctx)) continue
      entries.push({
        id: `${def.id}:${kext.name}`,
        name: kext.name,
        kind: 'kext',
        reason: kext.reason,
        required: Boolean(kext.required),
        source: def.repo ? `github.com/${def.repo}` : 'locale',
        dest: `Kexts/${kext.name}`
      })
    }
  }

  for (const driver of CORE_DRIVERS) {
    entries.push({
      id: `driver:${driver.id}`,
      name: driver.name,
      kind: 'driver',
      reason: driver.reason,
      required: driver.required,
      source: driver.source,
      dest: `Drivers/${driver.name}`
    })
  }

  const order = new Map<string, number>([
    ['Lilu.kext', 0],
    ['VirtualSMC.kext', 1]
  ])
  entries.sort((a, b) => (order.get(a.name) ?? 50) - (order.get(b.name) ?? 50))
  return entries
}

export function moduleDefById(id: string): ModuleDef | undefined {
  return MODULES.find((def) => def.id === id)
}

/** Moduli scaricabili effettivamente applicabili a questa macchina. */
export function applicableModules(
  profile: HardwareProfile,
  release: MacOsRelease
): { def: ModuleDef; kexts: string[] }[] {
  const ctx = buildContext(profile, release)
  const result: { def: ModuleDef; kexts: string[] }[] = []
  for (const def of MODULES) {
    if (def.manual) continue
    const kexts = def.kexts.filter((kext) => !kext.when || kext.when(ctx)).map((kext) => kext.name)
    if (kexts.length > 0) result.push({ def, kexts })
  }
  return result
}
