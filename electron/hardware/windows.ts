import type {
  AudioInfo,
  GpuInfo,
  HardwareProfile,
  NetInfo,
  StorageInfo
} from '../../shared/types'
import { parseJsonSafe, run, toNumber, firstString } from '../util/exec'
import { bytesToGb, looksLaptop, vendorFromPnp } from '../util/text'
import { classifyCpu } from './cpu'
import { buildLabel, computeFingerprint } from './fingerprint'

interface PsGpu {
  name?: string
  pnp?: string
  ram?: number | string
  driver?: string
}

interface PsDisk {
  model?: string
  size?: number | string
  interface?: string
  media?: string
  index?: number | string
  bus?: string
  boot?: boolean | string
  system?: boolean | string
}

interface PsNet {
  name?: string
  pnp?: string
  type?: string
}

interface PsAudio {
  name?: string
  pnp?: string
}

interface PsPayload {
  computer?: { Manufacturer?: string; Model?: string; SystemFamily?: string; TotalPhysicalMemory?: number | string; PCSystemType?: number | string }
  board?: { Manufacturer?: string; Product?: string; Version?: string }
  bios?: { Manufacturer?: string; SMBIOSBIOSVersion?: string; ReleaseDate?: string }
  cpu?: { Name?: string; Manufacturer?: string; NumberOfCores?: number | string; NumberOfLogicalProcessors?: number | string; Caption?: string }
  gpus?: PsGpu[]
  disks?: PsDisk[]
  net?: PsNet[]
  audio?: PsAudio[]
  secureBoot?: boolean | null
  firmwareType?: string | null
}

const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$cs = Get-CimInstance Win32_ComputerSystem
$bb = Get-CimInstance Win32_BaseBoard
$bios = Get-CimInstance Win32_BIOS
$cpu = @(Get-CimInstance Win32_Processor)[0]
$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object {
  [pscustomobject]@{ name = $_.Name; pnp = $_.PNPDeviceID; ram = $_.AdapterRAM; driver = $_.DriverVersion }
})
$diskBus = @{}
@(Get-Disk | ForEach-Object { $diskBus[[string]$_.Number] = [pscustomobject]@{ bus = [string]$_.BusType; boot = $_.IsBoot; system = $_.IsSystem } })
$disks = @(Get-CimInstance Win32_DiskDrive | ForEach-Object {
  $b = $diskBus[[string]$_.Index]
  [pscustomobject]@{
    model = $_.Model; size = $_.Size; interface = $_.InterfaceType; media = $_.MediaType;
    index = $_.Index; bus = if ($b) { $b.bus } else { '' };
    boot = if ($b) { $b.boot } else { $false }; system = if ($b) { $b.system } else { $false }
  }
})
$net = @(Get-CimInstance Win32_NetworkAdapter -Filter "PhysicalAdapter=True" | ForEach-Object {
  [pscustomobject]@{ name = $_.Name; pnp = $_.PNPDeviceID; type = $_.AdapterType }
})
$audio = @(Get-CimInstance Win32_SoundDevice | ForEach-Object {
  [pscustomobject]@{ name = $_.Name; pnp = $_.PNPDeviceID }
})
$secure = $null
try { $secure = Confirm-SecureBootUEFI } catch { $secure = $null }
$fw = $null
try { $fw = (Get-ComputerInfo -Property BiosFirmwareType).BiosFirmwareType } catch { $fw = $null }
[pscustomobject]@{
  computer = $cs; board = $bb; bios = $bios; cpu = $cpu; gpus = $gpus;
  disks = $disks; net = $net; audio = $audio; secureBoot = $secure; firmwareType = $fw
} | ConvertTo-Json -Depth 5 -Compress
`

export async function probeWindows(): Promise<HardwareProfile> {
  const warnings: string[] = []
  const result = await run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    SCRIPT
  ], 40_000)

  const payload = parseJsonSafe<PsPayload>(result.stdout)
  if (!payload) {
    throw new Error(
      `Impossibile leggere l'hardware tramite PowerShell. Output: ${(result.stderr || result.stdout).slice(0, 400)}`
    )
  }

  const cpuName = firstString(payload.cpu?.Name, payload.cpu?.Caption, 'CPU sconosciuta')
  const cpuVendor = firstString(payload.cpu?.Manufacturer)
  const flags: string[] = []
  const classified = classifyCpu(cpuName, cpuVendor, flags)

  const gpus: GpuInfo[] = (payload.gpus ?? [])
    .filter((gpu) => Boolean(gpu.name))
    .map((gpu) => {
      const name = firstString(gpu.name, 'GPU sconosciuta')
      return {
        vendor: vendorFromPnp(firstString(gpu.pnp), name),
        model: name,
        pnpId: firstString(gpu.pnp),
        vramGb: gpu.ram ? Math.round((toNumber(gpu.ram) / 1024 ** 3) * 10) / 10 : null,
        driver: firstString(gpu.driver),
        integrated: /intel|radeon\(tm\) graphics|vega \d+ graphics|uhd graphics|hd graphics/i.test(name)
      }
    })

  const storage: StorageInfo[] = (payload.disks ?? []).map((disk) => {
    const bus = firstString(disk.bus, disk.interface, 'sconosciuto')
    return {
      device: `\\\\.\\PhysicalDrive${firstString(disk.index, '0')}`,
      model: firstString(disk.model, 'Disco sconosciuto'),
      sizeGb: bytesToGb(toNumber(disk.size)),
      bus,
      removable: /usb/i.test(bus),
      rotational: false,
      mountpoints: []
    }
  })

  const network: NetInfo[] = (payload.net ?? [])
    .filter((adapter) => Boolean(adapter.name))
    .map((adapter) => {
      const name = firstString(adapter.name)
      const isWifi = /wireless|wi-fi|wifi|802\.11/i.test(name) || /wireless/i.test(firstString(adapter.type))
      const isBluetooth = /bluetooth/i.test(name)
      return {
        kind: isBluetooth ? 'bluetooth' : isWifi ? 'wifi' : 'ethernet',
        vendor: vendorFromPnp(firstString(adapter.pnp), name),
        model: name,
        pnpId: firstString(adapter.pnp),
        driver: ''
      }
    })

  const audio: AudioInfo[] = (payload.audio ?? [])
    .filter((device) => Boolean(device.name))
    .map((device) => ({
      vendor: /realtek/i.test(firstString(device.name)) ? 'Realtek' : 'Sconosciuto',
      model: firstString(device.name),
      pnpId: firstString(device.pnp)
    }))

  const productName = firstString(payload.computer?.Model, payload.board?.Product)
  const laptop = looksLaptop(productName, '') || /notebook|laptop/i.test(firstString(payload.computer?.SystemFamily))
  const firmwareMode: 'uefi' | 'legacy' | 'unknown' = /uefi/i.test(firstString(payload.firmwareType))
    ? 'uefi'
    : /bios|legacy/i.test(firstString(payload.firmwareType))
      ? 'legacy'
      : 'unknown'

  if (firmwareMode === 'unknown') {
    warnings.push('Tipo di firmware non rilevato: verifica che il sistema sia avviato in modalità UEFI.')
  }

  const board = {
    vendor: firstString(payload.board?.Manufacturer, payload.computer?.Manufacturer),
    model: firstString(payload.board?.Product),
    productName,
    biosVendor: firstString(payload.bios?.Manufacturer),
    biosVersion: firstString(payload.bios?.SMBIOSBIOSVersion),
    biosDate: firstString(payload.bios?.ReleaseDate)
  }

  const fingerprint = computeFingerprint({
    cpuModel: cpuName,
    cpuVendor,
    boardVendor: board.vendor,
    boardModel: `${board.model} ${board.productName}`,
    gpuIds: gpus.map((gpu) => gpu.pnpId || gpu.model),
    laptop,
    firmware: firmwareMode
  })

  return {
    os: 'windows',
    collectedAt: new Date().toISOString(),
    cpu: {
      vendor: cpuVendor,
      model: cpuName,
      family: classified.family,
      generation: classified.generation,
      cores: toNumber(payload.cpu?.NumberOfCores, 1),
      threads: toNumber(payload.cpu?.NumberOfLogicalProcessors, 1),
      arch: process.arch,
      flags
    },
    board,
    firmware: { mode: firmwareMode, secureBoot: payload.secureBoot ?? null },
    memoryGb: Math.round((toNumber(payload.computer?.TotalPhysicalMemory) / 1024 ** 3) * 10) / 10,
    gpus,
    storage,
    network,
    audio,
    usbControllers: [],
    laptop,
    fingerprint,
    label: buildLabel({ cpu: { model: cpuName } as HardwareProfile['cpu'], board, gpus }),
    warnings,
    sources: { powershell: 'ok' }
  }
}
