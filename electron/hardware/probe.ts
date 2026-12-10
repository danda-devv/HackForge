import type { HardwareProfile, HostOs } from '../../shared/types'
import { probeLinux } from './linux'
import { probeWindows } from './windows'

export function detectHostOs(platform: NodeJS.Platform = process.platform): HostOs {
  if (platform === 'linux') return 'linux'
  if (platform === 'win32') return 'windows'
  if (platform === 'darwin') return 'macos'
  return 'unknown'
}

export async function probeHardware(): Promise<HardwareProfile> {
  const host = detectHostOs()
  if (host === 'linux') return probeLinux()
  if (host === 'windows') return probeWindows()

  throw new Error(
    host === 'macos'
      ? 'Questa macchina è già un Mac: HackForge analizza hardware da Linux o Windows. Avvia l’app su uno dei due sistemi.'
      : `Piattaforma non supportata per l'analisi hardware: ${process.platform}`
  )
}
