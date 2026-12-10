import { createHash } from 'node:crypto'
import type { HardwareProfile } from '../../shared/types'

/**
 * Identità hardware stabile: usa solo dati che non cambiano tra un avvio e
 * l'altro (niente nomi di dischi, niente mount point, niente driver).
 */
export function computeFingerprint(parts: {
  cpuModel: string
  cpuVendor: string
  boardVendor: string
  boardModel: string
  gpuIds: string[]
  laptop: boolean
  firmware: string
}): string {
  const normalized = [
    parts.cpuVendor.toLowerCase(),
    parts.cpuModel.toLowerCase().replace(/\s+/g, ' '),
    parts.boardVendor.toLowerCase(),
    parts.boardModel.toLowerCase(),
    [...parts.gpuIds].map((id) => id.toLowerCase()).sort().join('|'),
    parts.laptop ? 'laptop' : 'desktop',
    parts.firmware
  ].join('::')
  return createHash('sha256').update(normalized).digest('hex').slice(0, 32)
}

export function buildLabel(profile: Pick<HardwareProfile, 'cpu' | 'board' | 'gpus'>): string {
  const cpu = profile.cpu.model || 'CPU sconosciuta'
  const board = profile.board.model || profile.board.productName || profile.board.vendor || 'Scheda sconosciuta'
  const gpu = profile.gpus[0]?.model ? ` · ${profile.gpus[0].model}` : ''
  return `${cpu} · ${board}${gpu}`
}
