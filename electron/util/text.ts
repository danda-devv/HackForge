import { readFile } from 'node:fs/promises'

/** Legge un file di sistema senza fallire se non esiste o non è leggibile. */
export async function readText(path: string): Promise<string> {
  try {
    const content = await readFile(path, 'utf8')
    return content.trim()
  } catch {
    return ''
  }
}

export function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim()
}

/** Estrae il nome commerciale da stringhe PCI tipo "NVIDIA Corporation GA104 [GeForce RTX 3070] [10de:2484]". */
export function cleanPciName(raw: string): string {
  let name = raw.replace(/\[[0-9a-f]{4}:[0-9a-f]{4}\]/gi, '').trim()
  const bracket = name.match(/\[([^\]]+)\]/)
  if (bracket && bracket[1]) name = bracket[1]
  name = name.replace(/^(NVIDIA Corporation|Advanced Micro Devices, Inc\. \[AMD\/ATI\]|Intel Corporation|Realtek Semiconductor Co\., Ltd\.)\s*/i, '')
  return normalizeWhitespace(name)
}

export function pciIds(raw: string): string {
  const match = raw.match(/\[([0-9a-f]{4}):([0-9a-f]{4})\]/i)
  return match ? `${match[1]!.toLowerCase()}:${match[2]!.toLowerCase()}` : ''
}

export function vendorFromPnp(pnpId: string, fallbackName: string): string {
  const match = pnpId.toUpperCase().match(/VEN_([0-9A-F]{4})/)
  if (match) {
    const map: Record<string, string> = {
      '10DE': 'NVIDIA',
      '1002': 'AMD',
      '1022': 'AMD',
      '8086': 'Intel',
      '8087': 'Intel',
      '10EC': 'Realtek',
      '14E4': 'Broadcom',
      '168C': 'Qualcomm Atheros',
      '1814': 'MediaTek',
      '1D6B': 'Linux Foundation'
    }
    const vendor = map[match[1]!]
    if (vendor) return vendor
  }
  if (/nvidia/i.test(fallbackName)) return 'NVIDIA'
  if (/amd|radeon|ati/i.test(fallbackName)) return 'AMD'
  if (/intel/i.test(fallbackName)) return 'Intel'
  if (/realtek/i.test(fallbackName)) return 'Realtek'
  if (/broadcom/i.test(fallbackName)) return 'Broadcom'
  if (/qualcomm|atheros/i.test(fallbackName)) return 'Qualcomm Atheros'
  return 'Sconosciuto'
}

export function looksLaptop(productName: string, chassis: string): boolean {
  if (/notebook|thinkpad|latitude|ideapad|probook|elitebook|vaio|aspire|vivobook|zenbook|precision|inspiron|pavilion/i.test(productName)) {
    return true
  }
  // SMBIOS chassis type: 8/9/10/14 = portable, 30/31/32 = tablet/convertible
  return ['8', '9', '10', '14', '30', '31', '32'].includes(chassis)
}

export function bytesToGb(bytes: number): number {
  return Math.round((bytes / 1024 ** 3) * 10) / 10
}
