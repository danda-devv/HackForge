/**
 * Download dell'installer macOS tramite i tool ufficiali, eseguiti in locale:
 *
 * - `macrecovery.py` (OpenCorePkg) scarica BaseSystem/RecoveryImage da Apple in
 *   `com.apple.recovery.boot`, pronto per la radice di una chiavetta FAT32.
 * - `gibMacOS` scarica i pacchetti dell'installer completo per una versione
 *   specifica (InstallAssistant.pkg per macOS 11 e successivi).
 *
 * Nessuna logica Apple reinventata: gli script vengono presi dai repository
 * upstream, verificati e lanciati con Python 3. Se Python manca il passo resta
 * opzionale e la EFI si prepara comunque.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { access, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import AdmZip from 'adm-zip'
import type {
  InstallerArtifact,
  InstallerEngine,
  InstallerEnv,
  InstallerProgress,
  InstallerRequest,
  InstallerResult
} from '../../shared/types'
import { releaseById, type MacOsRelease } from '../compat/releases'
import { run } from '../util/exec'

const MACRECOVERY_TAG = '1.0.8'
const MACRECOVERY_URL = `https://raw.githubusercontent.com/acidanthera/OpenCorePkg/${MACRECOVERY_TAG}/Utilities/macrecovery/macrecovery.py`
const GIBMACOS_URL = 'https://github.com/corpnewt/gibMacOS/archive/refs/heads/master.zip'
const GIBMACOS_ROOT = 'gibMacOS-master'
const USER_AGENT = 'HackForge/0.1 (+https://github.com/hackforge)'
/** MacPro7,1: board-id generico accettato dal servizio recovery di Apple. */
const DEFAULT_BOARD_ID = 'Mac-27AD2F918AE68F61'
const DEFAULT_MLB = '00000000000000000'
const MAX_LOG = 400

/** Riconosce la versione macOS dal nome di un installer già presente sul disco. */
const LOCAL_HINTS: { test: RegExp; name: string }[] = [
  { test: /tahoe|\b26([._-]|\b)/i, name: 'macOS Tahoe 26' },
  { test: /sequoia|\b15([._-]|\b)/i, name: 'macOS Sequoia 15' },
  { test: /sonoma|\b14([._-]|\b)/i, name: 'macOS Sonoma 14' },
  { test: /ventura|\b13([._-]|\b)/i, name: 'macOS Ventura 13' },
  { test: /monterey|\b12([._-]|\b)/i, name: 'macOS Monterey 12' },
  { test: /big[ _-]?sur|\b11([._-]|\b)/i, name: 'macOS Big Sur 11' },
  { test: /catalina|\b10\.15/i, name: 'macOS Catalina 10.15' }
]

/** Analizza un installer locale senza copiarlo né modificarlo. */
export async function inspectLocalInstaller(filePath: string): Promise<InstallerResult> {
  const name = basename(filePath)
  if (!/\.(pkg|dmg|iso|cdr|app)$/i.test(name)) {
    throw new Error('Formato non supportato: scegli un .pkg, .dmg, .iso o .app di macOS.')
  }
  const info = await stat(filePath)
  const isApp = /\.app$/i.test(name)
  const sizeMb = Math.round((info.size / 1024 / 1024) * 10) / 10
  if (!isApp && sizeMb < 100) {
    throw new Error(`Il file è di soli ${sizeMb} MB: un installer macOS completo ne occupa almeno diverse centinaia.`)
  }
  const detected = LOCAL_HINTS.find((hint) => hint.test.test(name))?.name ?? null
  return {
    ok: true,
    engine: 'local',
    outputDir: dirname(filePath),
    recoveryDir: null,
    localPath: filePath,
    detectedVersion: detected,
    artifacts: [{ name, path: filePath, sizeMb }],
    log: [
      `Uso l'installer già presente: ${filePath}`,
      detected ? `Versione riconosciuta dal nome: ${detected}` : 'Versione non riconosciuta dal nome del file'
    ],
    error: null
  }
}

interface PythonRuntime {
  command: string
  prefix: string[]
  version: string
}

let active: ChildProcess | null = null
let cancelled = false

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function probePython(): Promise<PythonRuntime | null> {
  const candidates: [string, string[]][] =
    process.platform === 'win32'
      ? [
          ['py', ['-3']],
          ['python', []],
          ['python3', []]
        ]
      : [
          ['python3', []],
          ['python', []]
        ]

  for (const [command, prefix] of candidates) {
    // `execFile` non passa dalla shell: nessuna interpolazione di percorsi.
    const result = await run(command, [...prefix, '--version'], 8_000)
    const output = `${result.stdout} ${result.stderr}`.trim()
    const match = output.match(/Python\s+(\d+)\.(\d+)\.(\d+)/i)
    if (result.code === 0 && match && Number(match[1]) >= 3) {
      return { command, prefix, version: `${match[1]}.${match[2]}.${match[3]}` }
    }
  }
  return null
}

export async function installerEnv(buildsRoot: string): Promise<InstallerEnv> {
  const python = await probePython()
  return {
    python: {
      available: Boolean(python),
      command: python ? [python.command, ...python.prefix].join(' ') : null,
      version: python?.version ?? null,
      hint: python
        ? `Python ${python.version} disponibile: gibMacOS e macrecovery girano in locale, senza servizi esterni.`
        : 'Python 3 non trovato. Installa Python 3 da python.org e riavvia HackForge. La EFI funziona anche senza, ma il download di macOS richiede Python.'
    },
    downloadRoot: join(buildsRoot, 'installer')
  }
}

async function downloadFile(url: string, target: string, log: (message: string) => void): Promise<void> {
  log(`Scarico ${url.split('/').pop() ?? 'tool'}…`)
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    redirect: 'follow',
    signal: AbortSignal.timeout(300_000)
  })
  if (!response.ok || !response.body) {
    throw new Error(`Download fallito (${response.status}) per ${url}`)
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, buffer)
}

export async function ensureMacrecovery(
  cacheDir: string,
  log: (message: string) => void = () => undefined
): Promise<string> {
  const dir = join(cacheDir, 'installer-tools', 'macrecovery', MACRECOVERY_TAG)
  const script = join(dir, 'macrecovery.py')
  if (await exists(script)) return script

  await downloadFile(MACRECOVERY_URL, script, log)
  const content = await readFile(script, 'utf8')
  if (!content.includes('Gather recovery information') || !content.includes('def action_download')) {
    throw new Error('macrecovery.py scaricato non valido: riprova o svuota la cache.')
  }
  return script
}

export async function ensureGibMacOS(
  cacheDir: string,
  log: (message: string) => void = () => undefined
): Promise<string> {
  const root = join(cacheDir, 'installer-tools', 'gibmacos')
  const script = join(root, GIBMACOS_ROOT, 'gibMacOS.py')
  if (await exists(script)) return script

  const archive = join(root, 'gibMacOS-master.zip')
  await downloadFile(GIBMACOS_URL, archive, log)
  await mkdir(root, { recursive: true })
  new AdmZip(archive).extractAllTo(root, true)
  if (!(await exists(script))) {
    throw new Error('Archivio gibMacOS non valido: gibMacOS.py non trovato.')
  }
  return script
}

/** Argomenti passati allo script Python. Esportata per i test offline. */
export function buildInstallerArgs(engine: InstallerEngine, release: MacOsRelease, outputDir: string): string[] {
  if (engine === 'macrecovery') {
    // `-os latest` chiede alla BoardID il recovery più recente disponibile.
    return ['-o', outputDir, '-b', DEFAULT_BOARD_ID, '-m', DEFAULT_MLB, '-os', 'latest', 'download']
  }
  // gibMacOS sceglie i pacchetti della versione; `--version` implica non interattivo.
  return ['-v', release.version, '--no-interactive', '-o', outputDir]
}

/**
 * Estrae la percentuale dalle righe "12.3/800.0 MB |...| 15.5% downloaded".
 * Le righe dei file minuscoli (chunklist da 0 MB) vengono ignorate: altrimenti
 * la barra salterebbe al 100% prima del download vero.
 */
export function parseInstallerPercent(line: string): number | null {
  const sizes = line.match(/([\d.]+)\s*\/\s*([\d.]+)\s*MB/i)
  if (sizes) {
    const total = Number(sizes[2])
    if (!Number.isFinite(total) || total <= 0) return null
  }
  const match = line.match(/(\d{1,3}(?:\.\d+)?)\s*%/)
  if (!match) return null
  const value = Number(match[1])
  if (!Number.isFinite(value)) return null
  return Math.max(0, Math.min(100, Math.round(value)))
}

async function directorySizeMb(path: string): Promise<number> {
  let total = 0
  const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const child = join(path, entry.name)
    if (entry.isDirectory()) total += await directorySizeMb(child)
    else total += (await stat(child).catch(() => null))?.size ?? 0
  }
  return total
}

async function scanArtifacts(root: string, depth = 2): Promise<InstallerArtifact[]> {
  const artifacts: InstallerArtifact[] = []

  async function walk(current: string, level: number): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        if (/\.app$/i.test(entry.name)) {
          const size = await directorySizeMb(path)
          artifacts.push({ name: entry.name, path, sizeMb: Math.round((size / 1024 / 1024) * 10) / 10 })
        } else if (level < depth) {
          await walk(path, level + 1)
        }
      } else if (/\.(dmg|chunklist|pkg|iso)$/i.test(entry.name)) {
        const info = await stat(path).catch(() => null)
        artifacts.push({
          name: entry.name,
          path,
          sizeMb: info ? Math.round((info.size / 1024 / 1024) * 10) / 10 : 0
        })
      }
    }
  }

  await walk(root, 0)
  return artifacts.sort((a, b) => b.sizeMb - a.sizeMb)
}

/** Interrompe il download in corso (chiamata dal pulsante Annulla della GUI). */
export function cancelInstaller(): void {
  cancelled = true
  const child = active
  active = null
  if (!child || child.killed) return
  try {
    child.kill('SIGTERM')
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true })
    }
  } catch {
    // Il processo era già terminato.
  }
}

export async function runInstaller(options: {
  cacheDir: string
  request: InstallerRequest
  onProgress: (event: InstallerProgress) => void
}): Promise<InstallerResult> {
  const { cacheDir, request, onProgress } = options
  const engine = request.engine
  const outputDir = request.outputDir
  const log: string[] = []
  let phase: InstallerProgress['phase'] = 'tool'
  let percent = 2

  const emit = (message: string, level: InstallerProgress['level'] = 'info'): void => {
    log.push(message)
    if (log.length > MAX_LOG) log.shift()
    onProgress({ phase, percent: Math.round(percent), message, level })
  }

  const release = releaseById(request.macosVersionId)
  if (!release) {
    return {
      ok: false,
      engine,
      outputDir,
      recoveryDir: null,
      artifacts: [],
      log,
      error: `Versione macOS non riconosciuta: ${request.macosVersionId}`
    }
  }
  if (!outputDir) {
    return { ok: false, engine, outputDir, recoveryDir: null, artifacts: [], log, error: 'Cartella di destinazione mancante' }
  }
  if (active) {
    return {
      ok: false,
      engine,
      outputDir,
      recoveryDir: null,
      artifacts: [],
      log,
      error: 'Un download è già in corso: attendi o premi Annulla.'
    }
  }

  const fail = (message: string): InstallerResult => {
    phase = 'done'
    percent = 100
    emit(message, 'error')
    return { ok: false, engine, outputDir, recoveryDir: null, artifacts: [], log, error: message }
  }

  cancelled = false

  try {
    emit('Cerco Python 3…')
    const python = await probePython()
    if (!python) return fail('Python 3 non trovato: installalo da python.org e riprova.')
    emit(`Python ${python.version} (${[python.command, ...python.prefix].join(' ')})`, 'ok')

    const tool =
      engine === 'macrecovery'
        ? await ensureMacrecovery(cacheDir, (message) => emit(message))
        : await ensureGibMacOS(cacheDir, (message) => emit(message))
    if (cancelled) return fail('Download annullato.')
    percent = 8
    emit(`Tool pronto: ${basename(tool)}`, 'ok')

    await mkdir(outputDir, { recursive: true })
    const args = buildInstallerArgs(engine, release, outputDir)
    phase = 'download'
    percent = 10
    emit(
      engine === 'macrecovery'
        ? 'Scarico il recovery Apple più recente (BaseSystem)…'
        : `Scarico l’installer completo di ${release.name}: possono servire molti GB.`
    )

    const exitCode = await new Promise<number>((resolve) => {
      const child = spawn(python.command, [...python.prefix, tool, ...args], {
        cwd: dirname(tool),
        env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
        windowsHide: true
      })
      active = child

      let pending = ''
      let lastPercent = -1
      let fileComplete = false

      const handle = (raw: string): void => {
        const line = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim()
        if (!line) return
        if (/download complete/i.test(line)) fileComplete = true
        const parsed = parseInstallerPercent(line)
        if (parsed !== null) {
          // Un nuovo file riparte da 0%: il marker "Download complete!" lo segnala.
          if (fileComplete) {
            lastPercent = -1
            fileComplete = false
          }
          if (parsed > lastPercent) {
            lastPercent = parsed
            percent = Math.min(95, 10 + parsed * 0.85)
            emit(line.slice(0, 200))
          }
          return
        }
        if (/verifying|chunklist|verification/i.test(line)) phase = 'verify'
        const level: InstallerProgress['level'] = /error|failed|invalid|not found/i.test(line)
          ? 'error'
          : /warn/i.test(line)
            ? 'warn'
            : /complete|success|verified|done/i.test(line)
              ? 'ok'
              : 'info'
        emit(line.slice(0, 300), level)
      }

      const onData = (chunk: Buffer): void => {
        pending += chunk.toString('utf8')
        const parts = pending.split(/[\r\n]+/)
        pending = parts.pop() ?? ''
        for (const part of parts) handle(part)
      }

      child.stdout?.on('data', onData)
      child.stderr?.on('data', onData)
      child.on('error', (error) => {
        emit(`Impossibile avviare Python: ${error.message}`, 'error')
        resolve(-1)
      })
      child.on('close', (code) => {
        active = null
        if (pending) handle(pending)
        resolve(code ?? -1)
      })
    })

    if (cancelled) return fail('Download annullato.')
    if (exitCode !== 0) return fail(`Il tool è terminato con codice ${exitCode}. Controlla il log.`)

    phase = 'verify'
    percent = 96
    emit('Controllo i file scaricati…')
    const artifacts = await scanArtifacts(outputDir)
    if (!artifacts.some((item) => /\.(dmg|pkg)$/i.test(item.name))) {
      return fail('Nessun file .dmg o .pkg trovato: il download potrebbe essere incompleto.')
    }

    percent = 100
    phase = 'done'
    emit(
      engine === 'macrecovery'
        ? 'Recovery pronto: lo script USB copierà com.apple.recovery.boot sulla chiavetta.'
        : 'Installer scaricato: crea la chiavetta con createinstallmedia da macOS.',
      'ok'
    )
    return {
      ok: true,
      engine,
      outputDir,
      recoveryDir: engine === 'macrecovery' ? outputDir : null,
      artifacts,
      log,
      error: null
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  } finally {
    active = null
  }
}
