export type CpuVendor = 'intel' | 'amd' | 'other'

export interface CpuClass {
  vendor: CpuVendor
  generation: number | null
  /** Famiglia commerciale normalizzata, utile per le regole di supporto. */
  family: string
  lowPower: boolean
}

/**
 * Riconosce la generazione Intel dal nome commerciale.
 * i7-9700K -> 9, i7-10700 -> 10, i7-1165G7 -> 11, i9-14900K -> 14,
 * Xeon E5-2680 v3 -> 4 (Haswell-EP), Xeon Scalable -> 6.
 */
export function intelGeneration(model: string): number | null {
  const xeon = model.match(/xeon[^a-z0-9]*.*?\b(?:e5|e7|w|d)?-?\s?(\d{3,4})\s*v(\d)\b/i)
  if (xeon) {
    const version = Number(xeon[2])
    const map: Record<number, number> = { 1: 2, 2: 3, 3: 4, 4: 5 }
    return map[version] ?? null
  }
  if (/xeon/i.test(model)) {
    if (/scalable|gold|silver|platinum|bronze/i.test(model)) return 6
    return null
  }
  const core = model.match(/\bi[3579]-(\d{4,5})[a-z]{0,3}\b/i)
  if (core && core[1]) {
    const digits = core[1]
    const two = Number(digits.slice(0, 2))
    if (two >= 10 && two <= 14) return two
    const one = Number(digits.slice(0, 1))
    if (one >= 2 && one <= 9) return one
    return null
  }
  // Nuova numerazione Intel Core / Core Ultra (serie 1 e 2).
  if (/\bcore\s*ultra\s*(5|7|9)\s*(1|2)\d{2}/i.test(model)) return 14
  if (/\bcore\s*(5|7)\s*(1|2)\d{2}/i.test(model)) return 14
  return null
}

export function classifyCpu(model: string, vendorId: string, flags: string[]): CpuClass {
  const vendor: CpuVendor = /amd/i.test(vendorId) || /amd|ryzen|athlon|threadripper|epyc/i.test(model)
    ? 'amd'
    : /intel|genuineintel/i.test(vendorId) || /intel|xeon|core/i.test(model)
      ? 'intel'
      : 'other'

  const lowPower = /celeron|pentium|atom|athlon|sempron|e-?series/i.test(model)
  let family = 'Sconosciuta'
  if (vendor === 'intel') {
    if (/xeon/i.test(model)) family = 'Intel Xeon'
    else if (/core\s*ultra/i.test(model)) family = 'Intel Core Ultra'
    else if (/\bi9\b/i.test(model)) family = 'Intel Core i9'
    else if (/\bi7\b/i.test(model)) family = 'Intel Core i7'
    else if (/\bi5\b/i.test(model)) family = 'Intel Core i5'
    else if (/\bi3\b/i.test(model)) family = 'Intel Core i3'
    else if (/celeron/i.test(model)) family = 'Intel Celeron'
    else if (/pentium/i.test(model)) family = 'Intel Pentium'
    else if (/atom/i.test(model)) family = 'Intel Atom'
  } else if (vendor === 'amd') {
    if (/threadripper/i.test(model) || /epyc/i.test(model)) family = 'AMD HEDT'
    else if (/ryzen\s*9/i.test(model)) family = 'AMD Ryzen 9'
    else if (/ryzen\s*7/i.test(model)) family = 'AMD Ryzen 7'
    else if (/ryzen\s*5/i.test(model)) family = 'AMD Ryzen 5'
    else if (/ryzen\s*3/i.test(model)) family = 'AMD Ryzen 3'
    else family = 'AMD'
  }

  const generation = vendor === 'intel' ? intelGeneration(model) : null
  if (!flags.includes('sse4_2') && flags.length > 0) family = `${family} (senza SSE4.2)`

  return { vendor, generation, family, lowPower }
}

export function hasFlag(flags: string[], flag: string): boolean {
  return flags.includes(flag)
}

export function generationName(generation: number | null): string {
  const names: Record<number, string> = {
    2: 'Sandy Bridge',
    3: 'Ivy Bridge',
    4: 'Haswell',
    5: 'Broadwell',
    6: 'Skylake',
    7: 'Kaby Lake',
    8: 'Coffee Lake',
    9: 'Coffee Lake Refresh',
    10: 'Comet Lake',
    11: 'Tiger Lake',
    12: 'Alder Lake',
    13: 'Raptor Lake',
    14: 'Raptor Lake Refresh / Meteor Lake'
  }
  return generation ? (names[generation] ?? `Gen ${generation}`) : 'generazione sconosciuta'
}
