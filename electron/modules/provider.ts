import AdmZip from 'adm-zip'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, normalize, sep } from 'node:path'
import type { ModuleContext, ModuleDef } from './catalog'

export type LogFn = (level: 'info' | 'warn' | 'error' | 'ok', message: string) => void

export interface ExtractedKext {
  name: string
  path: string
}

export interface ModuleResult {
  ok: boolean
  id: string
  release: string | null
  kexts: ExtractedKext[]
  cached: boolean
  error?: string
}

export interface OpenCorePackage {
  ok: boolean
  version: string | null
  root: string | null
  archive: string | null
  cached: boolean
  error?: string
}

interface GitHubAsset {
  name: string
  browser_download_url: string
  size: number
}

interface GitHubRelease {
  tag_name: string
  assets: GitHubAsset[]
}

export interface ProviderOptions {
  cacheDir: string
  offline?: boolean
}

const USER_AGENT = 'HackForge/0.1 (+https://github.com/hackforge)'

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve())
  })
  return hash.digest('hex')
}

async function download(url: string, destination: string, log: LogFn): Promise<void> {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    redirect: 'follow',
    signal: AbortSignal.timeout(180_000)
  })
  if (!response.ok || !response.body) {
    throw new Error(`Download fallito (${response.status}) per ${url}`)
  }
  const total = Number(response.headers.get('content-length') ?? 0)
  const buffer = Buffer.from(await response.arrayBuffer())
  if (total > 0 && buffer.length < total * 0.9) {
    throw new Error(`Download incompleto (${buffer.length}/${total} byte)`)
  }
  await mkdir(dirname(destination), { recursive: true })
  await writeFile(destination, buffer)
  log('ok', `Scaricato ${url.split('/').pop()} (${(buffer.length / 1024 / 1024).toFixed(1)} MB)`)
}

function pickAsset(assets: GitHubAsset[], patterns: string[]): GitHubAsset | undefined {
  const zips = assets.filter((asset) => /\.zip$/i.test(asset.name) && !/debug/i.test(asset.name))
  for (const pattern of patterns) {
    const needle = pattern.toLowerCase()
    const found = zips.find((asset) => asset.name.toLowerCase().includes(needle))
    if (found) return found
  }
  return zips[0]
}

/** Estrae una cartella .kext da uno zip, ovunque si trovi. */
async function extractKext(zip: AdmZip, kextName: string, destRoot: string, log: LogFn): Promise<ExtractedKext | null> {
  const wanted = kextName.toLowerCase()
  const entries = zip.getEntries().map((entry) => ({ entry, path: entry.entryName.replace(/\\/g, '/') }))
  const marker = entries.find(({ path }) => {
    const segments = path.split('/')
    return segments.some((segment) => segment.toLowerCase() === wanted)
  })
  if (!marker) return null

  const segments = marker.path.split('/')
  const index = segments.findIndex((segment) => segment.toLowerCase() === wanted)
  const prefix = `${segments.slice(0, index + 1).join('/')}/`
  const target = join(destRoot, kextName)
  await rm(target, { recursive: true, force: true })

  let files = 0
  for (const { entry, path } of entries) {
    if (!path.startsWith(prefix) || entry.isDirectory) continue
    const relative = path.slice(prefix.length)
    if (!relative || relative.includes('..')) continue
    const outPath = join(target, ...relative.split('/'))
    if (!normalize(outPath).startsWith(normalize(target + sep))) continue
    await mkdir(dirname(outPath), { recursive: true })
    await writeFile(outPath, entry.getData())
    files += 1
  }
  if (files === 0) return null
  log('ok', `Estratto ${kextName} (${files} file)`)
  return { name: kextName, path: target }
}

function moduleKexts(def: ModuleDef, ctx: ModuleContext): string[] {
  return def.kexts.filter((kext) => !kext.when || kext.when(ctx)).map((kext) => kext.name)
}

export interface ModuleProvider {
  ensureModule(def: ModuleDef, ctx: ModuleContext, log: LogFn): Promise<ModuleResult>
  ensureOpenCore(log: LogFn): Promise<OpenCorePackage>
  ensureRawFile(id: string, url: string, filename: string, log: LogFn): Promise<string | null>
}

export class GithubProvider implements ModuleProvider {
  private readonly cacheDir: string
  private readonly offline: boolean
  private readonly releaseCache = new Map<string, GitHubRelease>()

  constructor(options: ProviderOptions) {
    this.cacheDir = options.cacheDir
    this.offline = Boolean(options.offline)
  }

  private async release(repo: string, log: LogFn): Promise<GitHubRelease> {
    const cached = this.releaseCache.get(repo)
    if (cached) return cached

    const metaPath = join(this.cacheDir, 'github', `${repo.replace('/', '__')}.json`)
    let stale: GitHubRelease | null = null
    if (await exists(metaPath)) {
      try {
        const parsed = JSON.parse(await readFile(metaPath, 'utf8')) as { fetchedAt: string; release: GitHubRelease }
        stale = parsed.release
        const age = Date.now() - new Date(parsed.fetchedAt).getTime()
        if (age < 6 * 60 * 60 * 1000) {
          this.releaseCache.set(repo, parsed.release)
          return parsed.release
        }
      } catch {
        stale = null
      }
    }

    if (this.offline) {
      if (stale) return stale
      throw new Error('Modalità offline: nessuna release in cache per ' + repo)
    }

    try {
      const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(20_000)
      })
      if (!response.ok) throw new Error(`GitHub ${response.status}`)
      const data = (await response.json()) as GitHubRelease
      if (!data.tag_name) throw new Error('Release senza tag')
      await mkdir(dirname(metaPath), { recursive: true })
      await writeFile(metaPath, JSON.stringify({ fetchedAt: new Date().toISOString(), release: data }, null, 2))
      this.releaseCache.set(repo, data)
      return data
    } catch (error) {
      if (stale) {
        log('warn', `Offline o GitHub non raggiungibile: uso la release in cache per ${repo}`)
        return stale
      }
      throw error
    }
  }

  async ensureModule(def: ModuleDef, ctx: ModuleContext, log: LogFn): Promise<ModuleResult> {
    const base: ModuleResult = { ok: false, id: def.id, release: null, kexts: [], cached: false }
    if (!def.repo) {
      return { ...base, error: 'Modulo senza repository' }
    }
    if (this.offline) {
      log('warn', `Offline: salto ${def.label}`)
    }

    try {
      const release = await this.release(def.repo, log)
      const version = release.tag_name
      const patterns = [...(def.assetPatterns ?? [])]
      if (def.id === 'airportitlwm' && ctx.release.airportKeyword) {
        patterns.unshift(ctx.release.airportKeyword.toLowerCase())
      }
      const candidates =
        def.id === 'itlwm'
          ? release.assets.filter((item) => !/airport/i.test(item.name))
          : release.assets
      const asset = pickAsset(candidates, patterns)
      if (!asset) throw new Error(`Nessun asset .zip nella release ${version} di ${def.repo}`)

      const moduleDir = join(this.cacheDir, 'modules', def.id, version.replace(/[^\w.-]/g, '_'))
      const archive = join(moduleDir, 'pkg.zip')
      const kextsDir = join(moduleDir, 'kexts')
      const wanted = moduleKexts(def, ctx)

      let cached = false
      if (await exists(archive)) {
        const allPresent = await Promise.all(wanted.map((name) => exists(join(kextsDir, name, 'Contents', 'Info.plist'))))
        cached = allPresent.every(Boolean)
      }

      if (!cached) {
        log('info', `${def.label}: scarico ${asset.name} da GitHub (${version})`)
        await mkdir(moduleDir, { recursive: true })
        await download(asset.browser_download_url, archive, log)
        const zip = new AdmZip(archive)
        await mkdir(kextsDir, { recursive: true })
        const extracted: ExtractedKext[] = []
        for (const name of wanted) {
          const result = await extractKext(zip, name, kextsDir, log)
          if (result) {
            extracted.push(result)
          } else {
            log('warn', `${def.label}: ${name} non trovato nell’archivio ${asset.name}`)
          }
        }
        const digest = await sha256File(archive)
        await writeFile(
          join(moduleDir, 'manifest.json'),
          JSON.stringify({ id: def.id, repo: def.repo, version, asset: asset.name, sha256: digest, kexts: extracted.map((k) => k.name) }, null, 2)
        )
      } else {
        log('ok', `${def.label}: già in cache (${version})`)
      }

      const kexts: ExtractedKext[] = []
      for (const name of wanted) {
        const path = join(kextsDir, name)
        if (await exists(join(path, 'Contents', 'Info.plist'))) kexts.push({ name, path })
      }
      if (kexts.length === 0) throw new Error('Nessun kext estratto dall’archivio')

      return { ok: true, id: def.id, release: version, kexts, cached }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log('error', `${def.label}: ${message}`)
      return { ...base, error: message }
    }
  }

  async ensureOpenCore(log: LogFn): Promise<OpenCorePackage> {
    try {
      const release = await this.release('acidanthera/OpenCorePkg', log)
      const asset = release.assets.find((item) => /^opencore-.*-release\.zip$/i.test(item.name)) ?? pickAsset(release.assets, ['release.zip'])
      if (!asset) throw new Error('Asset OpenCore RELEASE non trovato')
      const version = release.tag_name
      const target = join(this.cacheDir, 'opencore', version.replace(/[^\w.-]/g, '_'))
      const archive = join(target, asset.name)
      const corePath = join(target, 'X64', 'EFI', 'OC', 'OpenCore.efi')

      if (await exists(corePath)) {
        log('ok', `OpenCore ${version}: già in cache`)
        return { ok: true, version, root: target, archive, cached: true }
      }

      await mkdir(target, { recursive: true })
      if (!(await exists(archive))) {
        log('info', `Scarico OpenCore ${version}…`)
        await download(asset.browser_download_url, archive, log)
      }
      log('info', 'Estraggo OpenCore…')
      const zip = new AdmZip(archive)
      zip.extractAllTo(target, true)

      if (!(await exists(corePath))) throw new Error('Archivio OpenCore non valido: OpenCore.efi mancante')
      const digest = await sha256File(archive)
      await writeFile(join(target, 'manifest.json'), JSON.stringify({ version, asset: asset.name, sha256: digest }, null, 2))
      return { ok: true, version, root: target, archive, cached: false }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log('error', `OpenCore: ${message}`)
      return { ok: false, version: null, root: null, archive: null, cached: false, error: message }
    }
  }

  async ensureRawFile(id: string, url: string, filename: string, log: LogFn): Promise<string | null> {
    const target = join(this.cacheDir, 'raw', id, filename)
    if (await exists(target)) return target
    try {
      log('info', `Scarico ${filename}…`)
      await download(url, target, log)
      return target
    } catch (error) {
      log('error', `${filename}: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }
}
