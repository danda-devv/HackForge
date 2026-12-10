import { readFile, readdir, readlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import type {
  AudioInfo,
  CpuInfo,
  GpuInfo,
  HardwareProfile,
  NetInfo,
  StorageInfo
} from '../../shared/types'
import { run, parseJsonSafe } from '../util/exec'
import {
  bytesToGb,
  cleanPciName,
  looksLaptop,
  normalizeWhitespace,
  pciIds,
  readText
} from '../util/text'
import { classifyCpu } from './cpu'
import { buildLabel, computeFingerprint } from './fingerprint'

interface LspciEntry {
  slot: string
  raw: string
  className: string
  name: string
  ids: string
}

interface LsblkDevice {
  name?: string
  model?: string | null
  size?: number | string
  type?: string
  rm?: boolean | string
  tran?: string | null
  mountpoint?: string | null
  rota?: boolean | string
  children?: LsblkDevice[]
}

async function lspci(): Promise<LspciEntry[]> {
  const out = await run('lspci', ['-nn', '-D'])
  if (out.code !== 0 || !out.stdout.trim()) return []
  const entries: LspciEntry[] = []
  for (const line of out.stdout.split('\n')) {
    const match = line.match(/^([0-9a-f:.]+)\s+([^:]+):\s*(.+)$/i)
    if (!match) continue
    const raw = `${match[2]!.trim()}: ${match[3]!.trim()}`
    entries.push({
      slot: match[1]!,
      raw,
      className: match[2]!.trim(),
      name: cleanPciName(match[3]!),
      ids: pciIds(match[3]!)
    })
  }
  return entries
}

async function driverForSlot(slot: string): Promise<string> {
  try {
    const target = await readlink(`/sys/bus/pci/devices/${slot}/driver`)
    return target.split('/').pop() ?? ''
  } catch {
    return ''
  }
}

async function cpuInfo(): Promise<CpuInfo> {
  const raw = await readText('/proc/cpuinfo')
  const first = raw.split(/\n\s*\n/)[0] ?? ''
  const get = (key: string): string => {
    const match = first.match(new RegExp(`^${key}\\s*:\\s*(.+)$`, 'm'))
    return match?.[1]?.trim() ?? ''
  }
  const model = get('model name') || get('Processor')
  const vendorId = get('vendor_id')
  const flags = get('flags').split(/\s+/).filter(Boolean)
  const threads = raw.split('\n').filter((line) => line.startsWith('processor')).length
  const cores = Number.parseInt(get('cpu cores'), 10)

  return {
    vendor: vendorId || (classifyCpu(model, '', flags).vendor === 'amd' ? 'AuthenticAMD' : 'GenuineIntel'),
    model: model || 'CPU sconosciuta',
    family: classifyCpu(model, vendorId, flags).family,
    generation: classifyCpu(model, vendorId, flags).generation,
    cores: Number.isFinite(cores) && cores > 0 ? cores : threads,
    threads: threads || cores || 1,
    arch: process.arch,
    flags
  }
}

async function memoryGb(): Promise<number> {
  const raw = await readText('/proc/meminfo')
  const match = raw.match(/^MemTotal:\s*(\d+)\s*kB/m)
  return match?.[1] ? Math.round((Number(match[1]) / 1024 / 1024) * 10) / 10 : 0
}

async function secureBoot(): Promise<boolean | null> {
  const mok = await run('mokutil', ['--sb-state'])
  if (mok.code === 0 && /enabled|disabled/i.test(mok.stdout)) {
    return /enabled/i.test(mok.stdout)
  }
  try {
    const dir = '/sys/firmware/efi/efivars'
    const files = await readdir(dir)
    const name = files.find((file) => file.startsWith('SecureBoot-'))
    if (!name) return null
    const buffer = await readFile(`${dir}/${name}`)
    // 4 byte di attributi EFI + valore
    return buffer.length > 4 ? buffer[buffer.length - 1] === 1 : null
  } catch {
    return null
  }
}

async function storage(): Promise<StorageInfo[]> {
  const lsblk = await run('lsblk', [
    '-J',
    '-b',
    '-o',
    'NAME,MODEL,SIZE,TYPE,RM,TRAN,MOUNTPOINT,ROTA'
  ])
  const parsed = parseJsonSafe<{ blockdevices?: LsblkDevice[] }>(lsblk.stdout)
  const result: StorageInfo[] = []
  for (const device of parsed?.blockdevices ?? []) {
    if (device.type !== 'disk') continue
    result.push({
      device: `/dev/${device.name}`,
      model: normalizeWhitespace(device.model ?? '') || String(device.name),
      sizeGb: bytesToGb(Number(device.size ?? 0)),
      bus: device.tran ?? 'sconosciuto',
      removable: device.rm === true || device.rm === '1',
      rotational: device.rota === true || device.rota === '1',
      mountpoints: []
    })
  }
  return result
}

export async function probeLinux(): Promise<HardwareProfile> {
  const warnings: string[] = []
  const sources: Record<string, string> = {}
  const dmi = async (name: string): Promise<string> => {
    const value = await readText(`/sys/class/dmi/id/${name}`)
    return value
  }

  const [cpu, mem, devices, disks, sb] = await Promise.all([
    cpuInfo(),
    memoryGb(),
    lspci(),
    storage(),
    secureBoot()
  ])

  const board = {
    vendor: await dmi('board_vendor'),
    model: await dmi('board_name'),
    productName: await dmi('product_name') || (await dmi('product_version')),
    biosVendor: await dmi('bios_vendor'),
    biosVersion: await dmi('bios_version'),
    biosDate: await dmi('bios_date')
  }
  const chassis = await dmi('chassis_type')
  const laptop = looksLaptop(`${board.productName} ${board.model}`, chassis)

  if (devices.length === 0) warnings.push('lspci non disponibile: installa pciutils per analizzare GPU e rete.')
  sources.lspci = devices.length > 0 ? 'ok' : 'non disponibile'
  sources.sysfs = 'ok'

  const gpuEntries = devices.filter((entry) => /vga|3d|display/i.test(entry.className))
  const gpus: GpuInfo[] = []
  for (const entry of gpuEntries) {
    const integrated = /intel/i.test(entry.name) || entry.ids.startsWith('8086:')
    gpus.push({
      vendor: /nvidia/i.test(entry.name)
        ? 'NVIDIA'
        : /amd|radeon|ati/i.test(entry.name)
          ? 'AMD'
          : /intel/i.test(entry.name)
            ? 'Intel'
            : 'Sconosciuto',
      model: entry.name,
      pnpId: entry.ids,
      vramGb: null,
      driver: await driverForSlot(entry.slot),
      integrated
    })
  }

  const network: NetInfo[] = []
  for (const entry of devices.filter((e) => /ethernet|network/i.test(e.className))) {
    const wifi = /wireless|wi-fi|wifi|802\.11|ath9k|ath10k|iwlwifi/i.test(entry.raw)
    network.push({
      kind: wifi ? 'wifi' : 'ethernet',
      vendor: /intel/i.test(entry.name)
        ? 'Intel'
        : /realtek/i.test(entry.name)
          ? 'Realtek'
          : /broadcom/i.test(entry.name)
            ? 'Broadcom'
            : /atheros|qualcomm/i.test(entry.name)
              ? 'Qualcomm Atheros'
              : /mediatek/i.test(entry.name)
                ? 'MediaTek'
                : 'Sconosciuto',
      model: entry.name,
      pnpId: entry.ids,
      driver: await driverForSlot(entry.slot)
    })
  }

  const audio: AudioInfo[] = devices
    .filter((entry) => /audio/i.test(entry.className))
    .map((entry) => ({ vendor: /realtek/i.test(entry.name) ? 'Realtek' : 'Sconosciuto', model: entry.name, pnpId: entry.ids }))

  const usbControllers = devices
    .filter((entry) => /usb controller/i.test(entry.className))
    .map((entry) => entry.name)

  const fingerprint = computeFingerprint({
    cpuModel: cpu.model,
    cpuVendor: cpu.vendor,
    boardVendor: board.vendor,
    boardModel: `${board.model} ${board.productName}`,
    gpuIds: gpus.map((gpu) => gpu.pnpId || gpu.model),
    laptop,
    firmware: existsSync('/sys/firmware/efi') ? 'uefi' : 'legacy'
  })

  return {
    os: 'linux',
    collectedAt: new Date().toISOString(),
    cpu,
    board,
    firmware: {
      mode: existsSync('/sys/firmware/efi') ? 'uefi' : 'legacy',
      secureBoot: sb
    },
    memoryGb: mem,
    gpus,
    storage: disks,
    network,
    audio,
    usbControllers,
    laptop,
    fingerprint,
    label: buildLabel({ cpu, board, gpus }),
    warnings,
    sources
  }
}
