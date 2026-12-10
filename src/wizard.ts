import type { DriveInfo, PartitionOptions } from '../shared/types'

export interface WizardOptions {
  targetDevice: string
  usbDevice: string
  macosSizeGb: number
  efiSizeMb: number
  bootMode: 'single' | 'dual' | 'triple'
  existingOs: 'windows' | 'linux' | 'both' | 'none'
  shrinkPartition: string
}

export const DEFAULT_OPTIONS: WizardOptions = {
  targetDevice: '',
  usbDevice: '',
  macosSizeGb: 120,
  efiSizeMb: 300,
  bootMode: 'dual',
  existingOs: 'windows',
  shrinkPartition: ''
}

function filesystemOf(drive: DriveInfo, partition: string): PartitionOptions['filesystem'] {
  const child = drive.children.find((item) => item.device === partition || item.name === partition)
  const fs = (child?.filesystem ?? '').toLowerCase()
  if (fs.includes('ntfs')) return 'ntfs'
  if (fs.includes('ext4')) return 'ext4'
  if (fs.includes('xfs')) return 'xfs'
  if (fs.includes('apfs')) return 'apfs'
  return 'unknown'
}

export function toPartitionOptions(drives: DriveInfo[], options: WizardOptions): PartitionOptions | null {
  const target = drives.find((drive) => drive.device === options.targetDevice)
  if (!target) return null
  const usb = drives.find((drive) => drive.device === options.usbDevice) ?? null
  return {
    target,
    usb,
    macosSizeGb: options.macosSizeGb,
    efiSizeMb: options.efiSizeMb,
    bootMode: options.bootMode,
    existingOs: options.existingOs,
    shrinkPartition: options.shrinkPartition || target.children[0]?.device,
    filesystem: filesystemOf(target, options.shrinkPartition || target.children[0]?.device || '')
  }
}

export function cleanError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
}
