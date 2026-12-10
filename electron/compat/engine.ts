import type {
  BuildCheck,
  CompatIssue,
  CompatReport,
  CompatStage,
  HardwareProfile,
  Replacement,
  VersionOption
} from '../../shared/types'
import { classifyCpu, generationName } from '../hardware/cpu'
import { planModules } from '../modules/catalog'
import { assessGpu } from './gpu'
import { RELEASES, releaseById, type MacOsRelease } from './releases'

const REPLACEMENTS = {
  gpuNvidia: {
    product: 'AMD Radeon RX 6600 (8 GB)',
    why: 'Supporto Metal nativo da Monterey in su, senza Web Drivers.',
    priceHint: '≈ 180-230 € usata'
  },
  gpuAmdNew: {
    product: 'AMD Radeon RX 580 / RX 6600',
    why: 'Le GPU AMD Polaris e Navi sono le più compatibili con macOS.',
    priceHint: '≈ 100-230 €'
  },
  gpuIntel: {
    product: 'AMD Radeon RX 6600',
    why: 'Se la iGPU non è supportata, una GPU AMD dedicata risolve l’accelerazione.',
    priceHint: '≈ 180-230 €'
  },
  wifi: {
    product: 'Fenvi FV-T919 (BCM94360CD) oppure BCM94360NG M.2',
    why: 'Chipset Broadcom supportato nativamente: AirDrop, Handoff e Continuity.',
    priceHint: '≈ 35-60 €'
  },
  ethernet: {
    product: 'Scheda PCIe Intel I210/I211 oppure adattatore USB Ethernet',
    why: 'Driver nativo o kext stabile, indispensabile durante l’installazione.',
    priceHint: '≈ 20-40 €'
  },
  nvme: {
    product: 'NVMe WD SN770 / Crucial P3 / Samsung 970 EVO Plus',
    why: 'Controller NVMe con comportamento noto e stabile su macOS.',
    priceHint: '≈ 50-90 €'
  },
  audio: {
    product: 'DAC USB (es. Apple USB-C → jack 3,5 mm)',
    why: 'L’audio USB funziona senza kext aggiuntivi.',
    priceHint: '≈ 10-20 €'
  }
} satisfies Record<string, Replacement>

function issue(
  id: string,
  severity: CompatIssue['severity'],
  component: CompatIssue['component'],
  title: string,
  detail: string,
  extra: Partial<CompatIssue> = {}
): CompatIssue {
  return { id, severity, component, title, detail, ...extra }
}

/** Verifica se una GPU può accelerare la versione scelta. */
function checkGpus(profile: HardwareProfile, release: MacOsRelease): CompatIssue[] {
  const issues: CompatIssue[] = []
  if (profile.gpus.length === 0) {
    return [
      issue(
        'gpu-none',
        'warning',
        'gpu',
        'Nessuna GPU rilevata',
        'Senza una GPU con accelerazione Metal macOS si avvia in modalità software, molto lenta.',
        { replacement: REPLACEMENTS.gpuIntel }
      )
    ]
  }

  const assessments = profile.gpus.map(assessGpu)
  const anySupported = assessments.some(
    (gpu) => gpu.maxOrd >= release.ord && gpu.maxOrd > 0 && gpu.minOrd <= release.ord
  )

  for (const gpu of assessments) {
    const name = gpu.gpu.model
    if (gpu.maxOrd === 0) {
      const severity = anySupported ? 'warning' : 'blocker'
      issues.push(
        issue(
          `gpu-unsupported-${name}`,
          severity,
          'gpu',
          `GPU non supportata: ${name}`,
          `${gpu.notes}${anySupported ? ' macOS userà un’altra GPU presente.' : ' Nessuna GPU di questa macchina può accelerare la versione scelta.'}`,
          {
            affected: name,
            replacement: gpu.vendor === 'nvidia' ? REPLACEMENTS.gpuNvidia : REPLACEMENTS.gpuAmdNew,
            workaround: gpu.vendor === 'intel' ? 'Disabilita la iGPU nel BIOS o via device-id, se hai una GPU AMD dedicata.' : undefined
          }
        )
      )
      continue
    }
    if (gpu.maxOrd < release.ord) {
      issues.push(
        issue(
          `gpu-too-new-${name}`,
          anySupported ? 'warning' : 'blocker',
          'gpu',
          `GPU troppo vecchia per ${release.name}: ${name}`,
          `Ultima versione con accelerazione: macOS ${gpu.maxOrd >= 16 ? gpu.maxOrd - 15 : `10.${gpu.maxOrd}`}. ${gpu.notes}`,
          {
            affected: name,
            replacement: gpu.vendor === 'nvidia' ? REPLACEMENTS.gpuNvidia : REPLACEMENTS.gpuAmdNew
          }
        )
      )
      continue
    }
    if (gpu.minOrd > release.ord) {
      issues.push(
        issue(
          `gpu-too-old-${name}`,
          anySupported ? 'warning' : 'blocker',
          'gpu',
          `GPU supportata solo dalle release più recenti: ${name}`,
          `Questa GPU richiede almeno macOS ${gpu.minOrd >= 16 ? gpu.minOrd - 15 : `10.${gpu.minOrd}`}. Scegli una versione più nuova.`,
          { affected: name }
        )
      )
      continue
    }
    if (gpu.status === 'legacy') {
      issues.push(
        issue(
          `gpu-legacy-${name}`,
          'warning',
          'gpu',
          `Supporto legacy per ${name}`,
          gpu.notes,
          { affected: name }
        )
      )
    }
    if (gpu.status === 'unknown') {
      issues.push(
        issue(`gpu-unknown-${name}`, 'warning', 'gpu', `GPU non riconosciuta: ${name}`, gpu.notes, { affected: name })
      )
    }
  }

  return issues
}

function checkCpu(profile: HardwareProfile, release: MacOsRelease): CompatIssue[] {
  const issues: CompatIssue[] = []
  const cpu = classifyCpu(profile.cpu.model, profile.cpu.vendor, profile.cpu.flags)
  const flagsKnown = profile.cpu.flags.length > 0

  if (profile.cpu.arch === 'arm64') {
    issues.push(
      issue(
        'cpu-arm64',
        'blocker',
        'cpu',
        'Processore ARM',
        'macOS su ARM è solo Apple Silicon: un hackintosh x86 non è possibile su questa macchina.'
      )
    )
    return issues
  }

  if (cpu.lowPower) {
    issues.push(
      issue(
        `cpu-lowpower-${release.id}`,
        release.ord >= 16 ? 'blocker' : 'warning',
        'cpu',
        'CPU a basso consumo (Celeron/Pentium/Atom)',
        'Queste CPU mancano delle istruzioni e dei core richiesti dalle release moderne di macOS.',
        { affected: profile.cpu.model }
      )
    )
  }

  if (cpu.vendor === 'amd') {
    issues.push(
      issue(
        'cpu-amd',
        'warning',
        'cpu',
        'CPU AMD: servono patch kernel',
        'Con OpenCore e le patch AMD Vanilla macOS funziona, ma restano limiti su iGPU (non supportata), virtualizzazione e alcune app Adobe. I kext AMD sono già previsti nel piano.',
        { affected: profile.cpu.model }
      )
    )
  }

  if (cpu.vendor === 'intel' && cpu.generation !== null) {
    if (cpu.generation < release.communityMinGen) {
      issues.push(
        issue(
          `cpu-too-old-${release.id}`,
          'blocker',
          'cpu',
          `CPU troppo vecchia per ${release.name}`,
          `${generationName(cpu.generation)} (${cpu.generation}ª gen) è sotto il minimo gestibile dalla community (${generationName(release.communityMinGen)}). Scegli una release precedente.`,
          { affected: profile.cpu.model }
        )
      )
    } else if (cpu.generation < release.officialMinGen) {
      issues.push(
        issue(
          `cpu-unofficial-${release.id}`,
          'warning',
          'cpu',
          `${generationName(cpu.generation)} fuori supporto ufficiale`,
          `Apple supporta ${release.name} da ${generationName(release.officialMinGen)} in su. Con OpenCore la macchina funziona, ma alcune funzioni (ibernazione, power management) richiedono patch aggiuntive.`,
          { affected: profile.cpu.model }
        )
      )
    }
  }

  if (release.requiresAvx2 && flagsKnown && !profile.cpu.flags.includes('avx2')) {
    issues.push(
      issue(
        `cpu-no-avx2-${release.id}`,
        'blocker',
        'cpu',
        'Manca AVX2',
        `${release.name} richiede istruzioni AVX2: il kernel non si avvia su questa CPU. Usa Monterey 12 o precedente, oppure cambia piattaforma.`,
        { affected: profile.cpu.model }
      )
    )
  }
  if (flagsKnown && !profile.cpu.flags.includes('sse4_2')) {
    issues.push(
      issue('cpu-no-sse42', 'blocker', 'cpu', 'Manca SSE4.2', 'macOS richiede SSE4.2 da Sierra in poi.', {
        affected: profile.cpu.model
      })
    )
  }

  return issues
}

function checkFirmware(profile: HardwareProfile): CompatIssue[] {
  const issues: CompatIssue[] = []
  if (profile.firmware.mode === 'legacy') {
    issues.push(
      issue(
        'firmware-legacy',
        'warning',
        'firmware',
        'Firmware in modalità BIOS legacy',
        'OpenCore preferisce UEFI. Attiva UEFI nel BIOS e disattiva CSM; se non è disponibile, l’avvio richiede passaggi extra.'
      )
    )
  }
  if (profile.firmware.secureBoot === true) {
    issues.push(
      issue(
        'firmware-secureboot',
        'warning',
        'firmware',
        'Secure Boot attivo',
        'Disattiva Secure Boot nel BIOS oppure configura Secure Boot di OpenCore con chiavi firmate, altrimenti la USB non viene avviata.'
      )
    )
  }
  return issues
}

function checkWireless(profile: HardwareProfile, release: MacOsRelease): CompatIssue[] {
  const issues: CompatIssue[] = []
  const wifi = profile.network.filter((item) => item.kind === 'wifi')

  for (const card of wifi) {
    const name = `${card.vendor} ${card.model}`.trim()
    if (/broadcom|bcm/i.test(name)) {
      if (/94360|943602|943224|94331|94360ng/i.test(name)) {
        issues.push(issue(`wifi-native-${name}`, 'info', 'wifi', `Wi-Fi nativo: ${name}`, 'Chipset Broadcom supportato senza kext aggiuntivi.'))
      } else {
        issues.push(
          issue(
            `wifi-broadcom-${name}`,
            'warning',
            'wifi',
            `Wi-Fi Broadcom con patch: ${name}`,
            'Serve AirportBrcmFixup e, per il Bluetooth, BrcmPatchRAM. AirDrop può richiedere patch del country code.',
            { affected: name }
          )
        )
      }
      continue
    }
    if (/intel/i.test(name)) {
      if (release.airportKeyword) {
        issues.push(
          issue(
            `wifi-intel-${name}`,
            'info',
            'wifi',
            `Wi-Fi Intel supportato: ${name}`,
            `HackForge include AirportItlwm per ${release.name}: stack Airport nativo, AirDrop/Continuity restano limitati.`,
            { affected: name }
          )
        )
      } else {
        issues.push(
          issue(
            `wifi-intel-new-${name}`,
            'warning',
            'wifi',
            `Wi-Fi Intel su ${release.name}: itlwm incluso`,
            'AirportItlwm non è aggiornato per questa release: HackForge include itlwm, che richiede HeliPort per l’interfaccia Wi-Fi. AirDrop e Handoff non sono disponibili.',
            { affected: name }
          )
        )
      }
      continue
    }
    if (wifi.length > 0 && card === wifi[0]) {
      issues.push(
        issue(
          `wifi-unsupported-${name}`,
          'warning',
          'wifi',
          `Wi-Fi non supportato: ${name || 'sconosciuto'}`,
          'Il chipset non ha driver macOS. Puoi installare via Ethernet e sostituire la scheda in un secondo momento.',
          { affected: name, replacement: REPLACEMENTS.wifi }
        )
      )
    }
  }

  return issues
}

function checkEthernet(profile: HardwareProfile): CompatIssue[] {
  const issues: CompatIssue[] = []
  const eth = profile.network.filter((item) => item.kind === 'ethernet')
  if (eth.length === 0) {
    issues.push(
      issue(
        'eth-none',
        'warning',
        'ethernet',
        'Nessuna scheda Ethernet rilevata',
        'Durante l’installazione macOS non ha Wi-Fi funzionante: serve una connessione via cavo o un adattatore USB Ethernet supportato.',
        { replacement: REPLACEMENTS.ethernet }
      )
    )
    return issues
  }

  for (const card of eth) {
    const name = `${card.vendor} ${card.model}`.trim()
    if (/intel/i.test(name)) {
      if (/i225|i226/i.test(name)) {
        issues.push(
          issue(
            `eth-i225-${name}`,
            'warning',
            'ethernet',
            'Ethernet Intel I225/I226: driver non incluso in macOS',
            'Serve il kext AppleIGC oppure una scheda Intel I210/I219 separata. La connessione può risultare instabile.',
            { affected: name, replacement: REPLACEMENTS.ethernet }
          )
        )
      } else {
        issues.push(issue(`eth-intel-${name}`, 'info', 'ethernet', `Ethernet Intel: ${name}`, 'Gestita da IntelMausi.'))
      }
      continue
    }
    if (/realtek/i.test(name) && /8125/i.test(name)) {
      issues.push(
        issue(`eth-rtl8125-${name}`, 'info', 'ethernet', `Realtek 2.5G: ${name}`, 'Gestita da LucyRTL8125Ethernet.')
      )
      continue
    }
    if (/realtek/i.test(name)) {
      issues.push(
        issue(`eth-rtl-${name}`, 'info', 'ethernet', `Realtek Gigabit: ${name}`, 'Gestita da RealtekRTL8111.')
      )
    }
  }
  return issues
}

function checkAudio(profile: HardwareProfile): CompatIssue[] {
  if (profile.audio.length === 0) return []
  const realtek = profile.audio.some((item) => /realtek/i.test(`${item.vendor} ${item.model}`))
  if (realtek) {
    return [
      issue(
        'audio-realtek',
        'info',
        'audio',
        'Audio Realtek integrato',
        'AppleALC viene incluso; il layout-id è impostato a 1 nel boot-args. Se l’audio non funziona, prova gli altri layout per il tuo codec.'
      )
    ]
  }
  return [
    issue(
      'audio-unknown',
      'warning',
      'audio',
      'Codec audio non riconosciuto',
      'Potrebbe servire un layout AppleALC specifico o un DAC USB.',
      { replacement: REPLACEMENTS.audio }
    )
  ]
}

function checkStorage(profile: HardwareProfile): CompatIssue[] {
  const issues: CompatIssue[] = []
  const text = profile.storage.map((disk) => disk.model).join(' ')
  if (/pm981|pm991|mzvlb|9a1/i.test(text)) {
    issues.push(
      issue(
        'storage-samsung-oem',
        'warning',
        'storage',
        'NVMe Samsung OEM potenzialmente incompatibile',
        'I controller PM981/PM991/9A1 causano panic o dischi non visti su macOS. Meglio usare un altro NVMe o un SSD SATA.',
        { replacement: REPLACEMENTS.nvme }
      )
    )
  }
  if (/optane/i.test(text)) {
    issues.push(
      issue('storage-optane', 'blocker', 'storage', 'Intel Optane non supportato', 'I dischi Optane non sono utilizzabili come disco di sistema su macOS.', {
        replacement: REPLACEMENTS.nvme
      })
    )
  }
  const nvme = profile.storage.some((disk) => /nvme/i.test(`${disk.bus} ${disk.model}`))
  if (nvme && !/pm981|pm991|mzvlb|9a1/i.test(text)) {
    issues.push(issue('storage-nvme', 'info', 'storage', 'NVMe compatibile', 'NVMeFix viene incluso per il risparmio energetico.'))
  }
  return issues
}

function checkPlatform(profile: HardwareProfile, release: MacOsRelease): CompatIssue[] {
  const issues: CompatIssue[] = []
  if (profile.laptop) {
    issues.push(
      issue(
        'laptop-notes',
        'info',
        'board',
        'Portatile: verifica i componenti interni',
        'Servono SMCBatteryManager, ECEnabler e una mappatura USB precisa; la maggior parte dei portatili consumer ha Wi-Fi non sostituibile e trackpad I2C problematici.'
      )
    )
  }
  if (profile.memoryGb > 0 && profile.memoryGb < 8) {
    issues.push(
      issue(
        'ram-low',
        profile.memoryGb < 4 && release.ord >= 16 ? 'blocker' : 'warning',
        'other',
        'RAM insufficiente',
        `${profile.memoryGb} GB sono pochi per ${release.name}: l’installer potrebbe non completare. Consigliati almeno 8 GB.`
      )
    )
  }
  if (profile.gpus.length > 0 && profile.laptop) {
    const hasNvidia = profile.gpus.some((gpu) => assessGpu(gpu).vendor === 'nvidia')
    const hasIntel = profile.gpus.some((gpu) => assessGpu(gpu).vendor === 'intel')
    if (hasNvidia && hasIntel) {
      issues.push(
        issue(
          'laptop-optimus',
          'warning',
          'gpu',
          'NVIDIA Optimus non supportato',
          'macOS userà solo la iGPU Intel; la GPU NVIDIA resta spenta. Disabilitala nel BIOS se possibile.'
        )
      )
    }
  }
  if (/apple/i.test(profile.board.vendor) && profile.os !== 'macos') {
    issues.push(issue('board-apple', 'info', 'board', 'Scheda madre Apple', 'Hardware Apple: OpenCore non è necessario.'))
  }
  return issues
}

function inspectionIssues(checks: BuildCheck[], stage: CompatStage): CompatIssue[] {
  if (stage !== 'post-build') return []
  return checks
    .filter((check) => check.status !== 'pass')
    .map((check) =>
      issue(
        `check-${check.id}`,
        check.status === 'fail' ? 'blocker' : 'warning',
        'other',
        check.label,
        check.detail
      )
    )
}

export function evaluate(
  profile: HardwareProfile,
  versionId: string,
  stage: CompatStage = 'pre-flight',
  checks: BuildCheck[] = []
): CompatReport {
  const release = releaseById(versionId)
  if (!release) {
    return {
      versionId,
      versionName: versionId,
      stage,
      issues: [issue('version-unknown', 'blocker', 'other', 'Versione sconosciuta', `La release ${versionId} non è nel catalogo.`)],
      blockers: 1,
      warnings: 0,
      score: 0,
      verdict: 'blocked',
      modules: []
    }
  }

  const issues = [
    ...checkCpu(profile, release),
    ...checkGpus(profile, release),
    ...checkFirmware(profile),
    ...checkWireless(profile, release),
    ...checkEthernet(profile),
    ...checkAudio(profile),
    ...checkStorage(profile),
    ...checkPlatform(profile, release),
    ...inspectionIssues(checks, stage)
  ]

  const blockers = issues.filter((item) => item.severity === 'blocker').length
  const warnings = issues.filter((item) => item.severity === 'warning').length
  const score = Math.max(0, 100 - blockers * 35 - warnings * 6)

  return {
    versionId: release.id,
    versionName: release.name,
    stage,
    issues,
    blockers,
    warnings,
    score,
    verdict: blockers > 0 ? 'blocked' : warnings > 0 ? 'risky' : 'go',
    modules: planModules(profile, release)
  }
}

function supportLevel(profile: HardwareProfile, release: MacOsRelease): VersionOption['support'] {
  const cpu = classifyCpu(profile.cpu.model, profile.cpu.vendor, profile.cpu.flags)
  if (cpu.vendor === 'amd') return 'community'
  if (cpu.generation === null) return 'community'
  if (cpu.generation >= release.officialMinGen) return 'native'
  if (cpu.generation >= release.communityMinGen) return 'community'
  return 'unsupported'
}

export function listVersions(profile: HardwareProfile): VersionOption[] {
  return RELEASES.map((release) => {
    const report = evaluate(profile, release.id, 'pre-flight')
    return {
      id: release.id,
      name: release.name,
      version: release.version,
      year: release.year,
      support: supportLevel(profile, release),
      supported: report.blockers === 0,
      recommended: false,
      blockers: report.blockers,
      warnings: report.warnings,
      notes: release.notes
    }
  })
}

export function recommendVersion(profile: HardwareProfile): VersionOption | null {
  const options = listVersions(profile).filter((option) => option.supported)
  if (options.length === 0) return null
  const native = options.filter((option) => option.support === 'native')
  const pool = native.length > 0 ? native : options
  const best = pool.sort((a, b) => {
    if (b.warnings !== a.warnings) return a.warnings - b.warnings
    return Number(b.version.split('.')[0] ?? 0) - Number(a.version.split('.')[0] ?? 0)
  })[0]
  return best ? { ...best, recommended: true } : null
}
