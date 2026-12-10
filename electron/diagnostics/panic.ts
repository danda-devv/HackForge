// Lettura dei log lasciati da OpenCore sulla partizione EFI dopo un avvio fallito.
//
// OpenCore, con Misc > Debug > ApplePanic = YES, scrive `panic-YYYY-MM-DD-HHMMSS.txt`
// nella radice della partizione che contiene la EFI; con Target = 67 scrive anche
// `opencore-YYYY-MM-DD-HHMMSS.txt`. Qui li cerchiamo, li leggiamo e traduciamo lo
// stack trace in cause concrete con le correzioni da applicare al config.plist.
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ConfigOverrides,
  PanicAnalysis,
  PanicFinding,
  PanicFix,
  PanicLogEntry,
  PanicScanResult
} from '../../shared/types'
import { run } from '../util/exec'

const MAX_LOG_BYTES = 512 * 1024
const PANIC_FILE = /^panic-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}\.txt$/i
const OC_FILE = /^opencore-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}\.txt$/i

function fix(id: string, label: string, patch: Omit<PanicFix, 'id' | 'label'>): PanicFix {
  return { id, label, ...patch }
}

interface Rule {
  id: string
  test: RegExp
  severity: PanicFinding['severity']
  title: string
  detail: string
  fixes: PanicFix[]
}

// Regole deterministiche: la prima che combacia con il testo del panic vince.
const RULES: Rule[] = [
  {
    id: 'unsupported-cpu',
    test: /unsupported cpu|unsupported processor|this cpu is not supported/i,
    severity: 'blocker',
    title: 'CPU non accettata dal kernel',
    detail:
      'Il kernel ha rifiutato la CPU: succede quando SMBIOS e generazione non corrispondono o quando mancano le patch per la piattaforma.',
    fixes: [
      fix('smbios-check', 'Riverifica lo SMBIOS con la generazione della CPU', {
        quirkPath: 'kernel',
        quirk: { key: 'ProvideCurrentCpuInfo', value: true }
      })
    ]
  },
  {
    id: 'acpi-platform',
    test: /AppleACPIPlatform|IOACPIFamily|AE_ALREADY_EXISTS|ACPI Error/i,
    severity: 'blocker',
    title: 'Panic su ACPI/AppleACPIPlatform',
    detail:
      'Tipico di VT-d attivo, tabelle ACPI duplicate o SSDT sbagliate. DisableIoMapper evita il blocco sul mapping IOMMU.',
    fixes: [
      fix('disable-iomapper', 'Attiva Kernel > Quirks > DisableIoMapper', {
        quirkPath: 'kernel',
        quirk: { key: 'DisableIoMapper', value: true }
      }),
      fix('no-vtd', 'Disattiva VT-d nel BIOS prima del prossimo avvio', {})
    ]
  },
  {
    id: 'cpu-power',
    test: /AppleIntelCPUPowerManagement|X86PlatformPlugin|AppleIntelPCH|CFG Lock/i,
    severity: 'warning',
    title: 'Panic sul power management della CPU',
    detail:
      'CFG Lock non sbloccato o SSDT-PLUG assente: il kernel non riesce a gestire gli MSR del power management.',
    fixes: [
      fix('xcpm-cfglock', 'Attiva AppleXcpmCfgLock', {
        quirkPath: 'kernel',
        quirk: { key: 'AppleXcpmCfgLock', value: true }
      }),
      fix('plug-ssdt', 'Verifica che SSDT-PLUG sia caricata (CPUFriend non serve)', {})
    ]
  },
  {
    id: 'usb',
    test: /IOUSBHostFamily|AppleUSBXHCI|IOUSBHostDevice|AppleUSBXHCIPCI/i,
    severity: 'warning',
    title: 'Panic sul controller USB',
    detail:
      'Porte USB non mappate o limite porte attivo: da Monterey in su XhciPortLimit non è affidabile e serve una mappa USB.',
    fixes: [
      fix('usb-map', 'Crea la mappa USB con USBToolBox e reinserisci USBToolBox.kext', {})
    ]
  },
  {
    id: 'gpu',
    test: /IOGraphicsFamily|AMDRadeon|AMDSupport|AppleIntelFramebuffer|IOAccelerator/i,
    severity: 'warning',
    title: 'Panic sulla grafica',
    detail:
      'Framebuffer o accelerazione GPU non corretti. Su AMD Navi serve agdpmod=pikera; su iGPU il platform-id va verificato.',
    fixes: [
      fix('agdpmod', 'Aggiungi agdpmod=pikera ai boot-args', { bootArg: 'agdpmod=pikera' })
    ]
  },
  {
    id: 'nvme',
    test: /IONVMeFamily|AppleNVMe|nvme.*timeout|AppleANS2/i,
    severity: 'warning',
    title: 'Panic sullo storage NVMe',
    detail:
      'Il controller NVMe non risponde come previsto: alcuni SSD OEM (PM981/PM991/9A1) causano panic. NVMeFix può aiutare, ma il disco va spesso sostituito.',
    fixes: [fix('nvmefix', 'Verifica NVMeFix.kext e considera un SSD diverso', {})]
  },
  {
    id: 'smc',
    test: /AppleSMC|VirtualSMC|SMC.*timeout/i,
    severity: 'warning',
    title: 'Panic su AppleSMC',
    detail: 'VirtualSMC non è caricato o è in conflitto con SMCBatteryManager/SMCProcessor.',
    fixes: [
      fix('virtualsmc', 'Controlla che VirtualSMC.kext sia la prima versione compatibile con OpenCore', {
        removeKext: 'SMCProcessor.kext'
      })
    ]
  },
  {
    id: 'lapic',
    test: /lapic|Local APIC|AppleAPIC/i,
    severity: 'warning',
    title: 'Panic sul Local APIC',
    detail: 'Alcune piattaforme richiedono LapicKernelPanic o un kernel patch per il timer.',
    fixes: [
      fix('lapic-quirk', 'Attiva Kernel > Quirks > LapicKernelPanic', {
        quirkPath: 'kernel',
        quirk: { key: 'LapicKernelPanic', value: true }
      })
    ]
  },
  {
    id: 'bluetooth',
    test: /IOBluetooth|BrcmPatchRAM|IntelBluetoothFirmware|BlueToolFixup/i,
    severity: 'info',
    title: 'Panic sul Bluetooth',
    detail: 'Il kext Bluetooth è in conflitto o non aggiornato: puoi rimuoverlo e usare una chiavetta BT USB.',
    fixes: [fix('bt-removal', 'Rimuovi IntelBluetoothFirmware/BlueToolFixup dalla EFI', { removeKext: 'BlueToolFixup.kext' })]
  },
  {
    id: 'kext-generic',
    test: /Lilu|WhateverGreen|AppleALC|RestrictEvents/i,
    severity: 'warning',
    title: 'Panic dentro un kext di terze parti',
    detail:
      'Lo stack trace punta a un kext non Apple: aggiornalo alla versione compatibile con OpenCore e macOS scelti, oppure rimuovilo.',
    fixes: []
  }
]

const KEXT_LINE = /(?:com\.apple\.[a-z0-9._-]+|as\.vit9696\.[a-z0-9._-]+|[a-z0-9-]+\.[a-z0-9.-]+\.[A-Za-z0-9._-]+)\s*\(\d/i

export function analyzePanicText(text: string, fileName = 'panic.txt'): PanicAnalysis {
  const kernelVersion = text.match(/Darwin Kernel Version ([^\n]+)/i)?.[1]?.trim() ?? null
  const panicLine = text.match(/^\s*panic\([^\n]*/m)?.[0]?.trim() ?? null
  const taskLine = text.match(/^\s*Panicked task[^\n]*/m)?.[0]?.trim() ?? null

  const backtraceSection = text.split(/Kernel Extensions in backtrace:/i)[1] ?? ''
  const backtrace: string[] = []
  for (const line of backtraceSection.split('\n').slice(0, 40)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (/^[A-Z0-9 ]+:/.test(trimmed)) break
    const match = trimmed.match(KEXT_LINE)
    if (match) backtrace.push(trimmed.split(/\s+/)[0]!.replace(/\(.*$/, ''))
  }

  const haystack = `${panicLine ?? ''}\n${text}`
  const findings: PanicFinding[] = []
  for (const rule of RULES) {
    if (!rule.test.test(haystack)) continue
    findings.push({
      id: rule.id,
      severity: rule.severity,
      title: rule.title,
      detail: rule.detail,
      suspect: backtrace[0] ?? null,
      fixes: rule.fixes
    })
    if (findings.length >= 3) break
  }

  if (findings.length === 0) {
    findings.push({
      id: 'unknown',
      severity: 'info',
      title: 'Panic senza firma riconosciuta',
      detail: panicLine
        ? `Il messaggio non corrisponde a una causa nota. Primo kext nello stack: ${backtrace[0] ?? 'non disponibile'}.`
        : 'Il file non contiene una riga panic(...) leggibile: controlla che sia il log giusto.',
      suspect: backtrace[0] ?? null,
      fixes: []
    })
  }

  const takenAt = fileName.match(/panic-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})/)
  const date = takenAt
    ? `${takenAt[1]}-${takenAt[2]}-${takenAt[3]}T${takenAt[4]}:${takenAt[5]}:${takenAt[6]}`
    : null

  return {
    file: fileName,
    fileName,
    takenAt: date,
    kernelVersion,
    panicLine: panicLine ?? taskLine,
    backtrace,
    findings,
    confidence: panicLine && backtrace.length > 0 ? 'alta' : panicLine ? 'media' : 'bassa'
  }
}

/** Traduce le correzioni proposte in override per il generatore di config.plist. */
export function overridesFromPanic(analysis: PanicAnalysis): ConfigOverrides {
  const kernelQuirks: Record<string, boolean | number> = {}
  const booterQuirks: Record<string, boolean | number> = {}
  const bootArgs: string[] = []
  const removeKexts: string[] = []
  const reasons: string[] = []

  for (const finding of analysis.findings) {
    for (const action of finding.fixes) {
      if (action.quirk && action.quirkPath === 'kernel') kernelQuirks[action.quirk.key] = action.quirk.value
      if (action.quirk && action.quirkPath === 'booter') booterQuirks[action.quirk.key] = action.quirk.value
      if (action.bootArg && !bootArgs.includes(action.bootArg)) bootArgs.push(action.bootArg)
      if (action.removeKext && !removeKexts.includes(action.removeKext)) removeKexts.push(action.removeKext)
      reasons.push(`${finding.title}: ${action.label}`)
    }
  }

  return { bootArgs, kernelQuirks, booterQuirks, removeKexts, reasons }
}

function isEfiRootName(name: string): boolean {
  return /^(efi|esp)$/i.test(name)
}

async function listMountRoots(): Promise<string[]> {
  const roots = new Set<string>()
  if (process.platform === 'linux') {
    const result = await run('lsblk', ['-J', '-b', '-o', 'NAME,TYPE,FSTYPE,MOUNTPOINT'])
    try {
      const parsed = JSON.parse(result.stdout) as { blockdevices?: { type?: string; fstype?: string | null; mountpoint?: string | null }[] }
      for (const device of parsed.blockdevices ?? []) {
        const fstype = (device.fstype ?? '').toLowerCase()
        if (device.mountpoint && /vfat|fat|msdos/.test(fstype)) roots.add(device.mountpoint)
      }
    } catch {
      // lsblk può non essere disponibile: restano i percorsi standard.
    }
    for (const base of ['/run/media', '/media', '/mnt']) {
      await addChildren(roots, base, 2)
    }
    return [...roots]
  }

  if (process.platform === 'win32') {
    const result = await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-PSDrive -PSProvider FileSystem | Select-Object -ExpandProperty Root'],
      15_000
    )
    for (const line of result.stdout.split(/\r?\n/)) {
      const drive = line.trim()
      if (/^[A-Za-z]:\\?$/.test(drive)) roots.add(drive.endsWith('\\') ? drive : `${drive}\\`)
    }
    return [...roots]
  }

  await addChildren(roots, '/Volumes', 1)
  return [...roots]
}

async function addChildren(roots: Set<string>, base: string, depth: number): Promise<void> {
  if (depth <= 0) return
  try {
    for (const entry of await readdir(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const path = join(base, entry.name)
      roots.add(path)
      await addChildren(roots, path, depth - 1)
    }
  } catch {
    // Percorso assente: niente da fare.
  }
}

async function logsInRoot(root: string): Promise<PanicLogEntry[]> {
  const found: PanicLogEntry[] = []
  const push = async (path: string, fileName: string): Promise<void> => {
    try {
      const info = await stat(path)
      found.push({
        path,
        fileName,
        kind: PANIC_FILE.test(fileName) ? 'panic' : 'opencore',
        modified: info.mtime.toISOString(),
        sizeKb: Math.round(info.size / 102.4) / 10,
        root
      })
    } catch {
      // File svanito durante la scansione.
    }
  }

  try {
    for (const entry of await readdir(root)) {
      if (PANIC_FILE.test(entry) || OC_FILE.test(entry)) await push(join(root, entry), entry)
    }
  } catch {
    // Radice non leggibile (permessi).
  }

  // Alcune chiavette tengono i log dentro EFI/OC o in una cartella EFI montata.
  try {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !isEfiRootName(entry.name)) continue
      const nested = join(root, entry.name)
      for (const file of await readdir(nested)) {
        if (PANIC_FILE.test(file)) await push(join(nested, file), file)
      }
    }
  } catch {
    // Nessuna cartella EFI.
  }

  return found
}

export async function scanPanicLogs(explicitPath?: string): Promise<PanicScanResult> {
  const roots = explicitPath ? [explicitPath] : await listMountRoots()
  const logs: PanicLogEntry[] = []
  for (const root of roots) logs.push(...(await logsInRoot(root)))
  logs.sort((a, b) => b.modified.localeCompare(a.modified))

  const newestPanic = logs.find((log) => log.kind === 'panic')
  if (!newestPanic) {
    return {
      scannedRoots: roots,
      logs: logs.slice(0, 20),
      panic: null,
      overrides: null,
      error: logs.length > 0 ? 'Trovati solo log di OpenCore: nessun panic-*.txt nella ESP.' : null
    }
  }

  try {
    const info = await stat(newestPanic.path)
    if (info.size > MAX_LOG_BYTES) {
      return {
        scannedRoots: roots,
        logs: logs.slice(0, 20),
        panic: null,
        overrides: null,
        error: `Log troppo grande (${Math.round(info.size / 1024)} KB): leggine la parte iniziale con un editor.`
      }
    }
    const text = await readFile(newestPanic.path, 'utf8')
    const analysis = analyzePanicText(text, newestPanic.fileName)
    return {
      scannedRoots: roots,
      logs: logs.slice(0, 20),
      panic: { ...analysis, file: newestPanic.path },
      overrides: overridesFromPanic(analysis),
      error: null
    }
  } catch (error) {
    return {
      scannedRoots: roots,
      logs: logs.slice(0, 20),
      panic: null,
      overrides: null,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
