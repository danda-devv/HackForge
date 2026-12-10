import type { DriveInfo, PartitionInfo } from '../shared/types'
import { parseJsonSafe, run, toNumber, firstString } from './util/exec'
import { bytesToGb } from './util/text'

interface LsblkNode {
  name?: string
  model?: string | null
  size?: number | string
  type?: string
  rm?: boolean | string
  tran?: string | null
  mountpoint?: string | null
  fstype?: string | null
  children?: LsblkNode[]
}

function isSystemMount(mountpoint: string | null | undefined): boolean {
  if (!mountpoint) return false
  return ['/', '/boot', '/boot/efi', '/EFI', '/System/Volumes/Data'].includes(mountpoint)
}

async function listLinux(): Promise<DriveInfo[]> {
  const result = await run('lsblk', [
    '-J',
    '-b',
    '-o',
    'NAME,MODEL,SIZE,TYPE,RM,TRAN,MOUNTPOINT,FSTYPE,PKNAME'
  ])
  const parsed = parseJsonSafe<{ blockdevices?: LsblkNode[] }>(result.stdout)
  const drives: DriveInfo[] = []

  for (const disk of parsed?.blockdevices ?? []) {
    if (disk.type !== 'disk') continue
    const children: PartitionInfo[] = []
    for (const part of disk.children ?? []) {
      if (part.type !== 'part' && part.type !== 'lvm') continue
      children.push({
        name: part.name ?? '',
        device: `/dev/${part.name}`,
        sizeGb: bytesToGb(toNumber(part.size)),
        filesystem: part.fstype ?? '',
        mountpoint: part.mountpoint ?? ''
      })
    }
    const mountpoints = children.map((child) => child.mountpoint).filter(Boolean)
    drives.push({
      id: disk.name ?? '',
      device: `/dev/${disk.name}`,
      model: (disk.model ?? '').trim() || disk.name || 'Disco',
      sizeGb: bytesToGb(toNumber(disk.size)),
      removable: disk.rm === true || disk.rm === '1' || /usb/i.test(disk.tran ?? ''),
      bus: disk.tran ?? 'sconosciuto',
      mountpoints,
      isSystem: children.some((child) => isSystemMount(child.mountpoint)),
      children
    })
  }
  return drives
}

interface PsPartition {
  name?: string
  device?: string
  size?: number | string
  fs?: string
  mount?: string
}

interface PsDisk {
  number?: number | string
  model?: string
  size?: number | string
  bus?: string
  boot?: boolean | string
  system?: boolean | string
  parts?: PsPartition[]
}

const PS_DISKS = `
$ErrorActionPreference = 'SilentlyContinue'
$list = @(Get-Disk | ForEach-Object {
  $d = $_
  $parts = @(Get-Partition -DiskNumber $d.Number | ForEach-Object {
    $vol = $null
    if ($_.DriveLetter) { $vol = Get-Volume -DriveLetter $_.DriveLetter }
    [pscustomobject]@{
      name = if ($_.DriveLetter) { "$($_.DriveLetter):" } else { "Partizione $($_.PartitionNumber)" }
      device = "Disk$($d.Number)Part$($_.PartitionNumber)"
      size = $_.Size
      fs = if ($vol) { $vol.FileSystem } else { '' }
      mount = if ($_.DriveLetter) { "$($_.DriveLetter):\\" } else { '' }
    }
  })
  [pscustomobject]@{
    number = $d.Number; model = $d.FriendlyName; size = $d.Size; bus = [string]$d.BusType;
    boot = $d.IsBoot; system = $d.IsSystem; parts = $parts
  }
})
$list | ConvertTo-Json -Depth 5 -Compress
`

async function listWindows(): Promise<DriveInfo[]> {
  const result = await run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    PS_DISKS
  ], 30_000)
  const parsed = parseJsonSafe<PsDisk[] | PsDisk>(result.stdout)
  const disks = Array.isArray(parsed) ? parsed : parsed ? [parsed] : []
  return disks.map((disk) => {
    const number = firstString(disk.number, '0')
    const children: PartitionInfo[] = (disk.parts ?? []).map((part) => ({
      name: firstString(part.name),
      device: firstString(part.device),
      sizeGb: bytesToGb(toNumber(part.size)),
      filesystem: firstString(part.fs),
      mountpoint: firstString(part.mount)
    }))
    return {
      id: number,
      device: `\\\\.\\PhysicalDrive${number}`,
      model: firstString(disk.model, `Disco ${number}`),
      sizeGb: bytesToGb(toNumber(disk.size)),
      removable: /usb/i.test(firstString(disk.bus)),
      bus: firstString(disk.bus, 'sconosciuto'),
      mountpoints: children.map((child) => child.mountpoint).filter(Boolean),
      isSystem: disk.system === true || disk.boot === true || disk.boot === 'True',
      children
    }
  })
}

export async function listDrives(): Promise<DriveInfo[]> {
  if (process.platform === 'linux') return listLinux()
  if (process.platform === 'win32') return listWindows()
  return []
}
