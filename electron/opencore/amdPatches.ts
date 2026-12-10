import { readFileSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isData, parsePlist, plistGet, type PlistValue } from '../util/plist'

type Dict = { [key: string]: PlistValue }

/**
 * Patch kernel ufficiali per CPU AMD, mantenute da AMD-OSX/AMD_Vanilla.
 * Sono "universali" tra 15h/16h/17h/19h e richiedono Kernel > Quirks >
 * ProvideCurrentCpuInfo = true (già attivo nel piano AMD).
 */
export const AMD_VANILLA_URL = 'https://raw.githubusercontent.com/AMD-OSX/AMD_Vanilla/master/patches.plist'

const CACHE_NAME = 'amd-vanilla-patches.plist'
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export interface AmdPatchesResult {
  ok: boolean
  patches: PlistValue[]
  source: 'cache' | 'network' | 'none'
  /** Numero di core fisici scritto nelle patch cpuid. */
  coreCount: number
  /** Data del file usato (ISO), vuota se non disponibile. */
  fetchedAt: string
  error: string
}

/**
 * Scrive il numero di core fisici (non thread) nella patch algrey
 * "Force cpuid_cores_per_package": il secondo byte della Replace è il valore.
 * 4 core → 04, 6 → 06, 8 → 08, 12 → 0C, 16 → 10, 24 → 18, 32 → 20.
 */
export function applyCoreCount(patch: PlistValue, cores: number): PlistValue {
  const dict = patch as Dict
  const replace = dict.Replace
  if (!isData(replace)) return patch
  const hex = replace.__data
  if (hex.length < 4) return patch
  const value = Math.max(1, Math.min(0xff, Math.round(cores))).toString(16).padStart(2, '0')
  return { ...dict, Replace: { __data: hex.slice(0, 2) + value + hex.slice(4) } }
}

function isCoreCountPatch(patch: PlistValue): boolean {
  const comment = (patch as Dict).Comment
  return typeof comment === 'string' && /cpuid_cores_per_package/i.test(comment)
}

async function readCache(cacheDir: string): Promise<{ text: string; age: number; date: string } | null> {
  const path = join(cacheDir, CACHE_NAME)
  try {
    const [text, info] = await Promise.all([readFile(path, 'utf8'), stat(path)])
    return { text, age: Date.now() - info.mtimeMs, date: info.mtime.toISOString() }
  } catch {
    return null
  }
}

function extractPatches(raw: string): PlistValue[] | null {
  const parsed = parsePlist(raw)
  const patches = plistGet(parsed, 'Kernel.Patch')
  if (!Array.isArray(patches) || patches.length < 10) return null
  return patches
}

/** Set già in cache, senza rete: usato dagli audit e dai test offline. */
export function patchesFromCacheSync(cacheDir: string, cores: number): PlistValue[] {
  try {
    const patches = extractPatches(readFileSync(join(cacheDir, CACHE_NAME), 'utf8'))
    if (!patches) return []
    return patches.map((patch) => (isCoreCountPatch(patch) ? applyCoreCount(patch, cores) : patch))
  } catch {
    return []
  }
}

/**
 * Carica il set Vanilla, lo mette in cache (30 giorni) e applica il core count.
 * Con offline=true usa solo la cache: nessuna richiesta di rete.
 */
export async function loadAmdVanillaPatches(input: {
  cores: number
  cacheDir: string
  offline?: boolean
}): Promise<AmdPatchesResult> {
  const cores = Math.max(1, Math.min(0xff, Math.round(input.cores || 6)))
  const fail = (error: string, source: AmdPatchesResult['source'] = 'none'): AmdPatchesResult => ({
    ok: false,
    patches: [],
    source,
    coreCount: cores,
    fetchedAt: '',
    error
  })

  const cached = await readCache(input.cacheDir)
  if (cached && (input.offline || cached.age < MAX_AGE_MS)) {
    const patches = extractPatches(cached.text)
    if (!patches) return fail('La cache delle patch AMD non è un plist valido', 'cache')
    return {
      ok: true,
      patches: patches.map((patch) => (isCoreCountPatch(patch) ? applyCoreCount(patch, cores) : patch)),
      source: 'cache',
      coreCount: cores,
      fetchedAt: cached.date,
      error: ''
    }
  }

  if (input.offline) {
    return fail('Nessuna patch AMD in cache: serve una connessione per scaricarle una volta')
  }

  try {
    const response = await fetch(AMD_VANILLA_URL, {
      headers: { 'user-agent': 'HackForge/0.1' },
      signal: AbortSignal.timeout(20000)
    })
    if (!response.ok) return fail(`Download patch AMD non riuscito (HTTP ${response.status})`)
    const text = await response.text()
    const patches = extractPatches(text)
    if (!patches) return fail('Il file delle patch AMD non contiene Kernel.Patch')
    await mkdir(input.cacheDir, { recursive: true })
    await writeFile(join(input.cacheDir, CACHE_NAME), text, 'utf8')
    return {
      ok: true,
      patches: patches.map((patch) => (isCoreCountPatch(patch) ? applyCoreCount(patch, cores) : patch)),
      source: 'network',
      coreCount: cores,
      fetchedAt: new Date().toISOString(),
      error: ''
    }
  } catch (error) {
    return fail(`Download patch AMD non riuscito: ${(error as Error).message}`, 'none')
  }
}
