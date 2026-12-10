import { chmod, copyFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { run } from '../util/exec'
import type { SerialInfo } from './config'
import { randomSerial } from './config'
import { randomUUID } from 'node:crypto'

function toolName(base: string): string {
  if (process.platform === 'win32') return `${base}.exe`
  return process.platform === 'linux' ? `${base}.linux` : base
}

/** Copia un tool di OpenCore nel workspace e lo rende eseguibile. */
export async function stageTool(openCoreRoot: string, toolDir: string, base: string, destDir: string): Promise<string | null> {
  const source = join(openCoreRoot, 'Utilities', toolDir, toolName(base))
  if (!existsSync(source)) return null
  await mkdir(destDir, { recursive: true })
  const target = join(destDir, toolName(base))
  await copyFile(source, target)
  if (process.platform !== 'win32') await chmod(target, 0o755)
  return target
}

export interface SerialResult {
  info: SerialInfo
  generated: boolean
  error?: string
}

/** Genera seriale e MLB validi per il modello SMBIOS scelto. */
export async function generateSerial(model: string, toolPath: string | null): Promise<SerialResult> {
  const fallback: SerialInfo = {
    model,
    serial: randomSerial(12),
    mlb: randomSerial(17),
    uuid: randomUUID().toUpperCase()
  }
  if (!toolPath) {
    return { info: fallback, generated: false, error: 'macserial non disponibile: seriale generato casualmente' }
  }
  const result = await run(toolPath, ['-m', model], 20_000)
  if (result.code !== 0 || !result.stdout.trim()) {
    return { info: fallback, generated: false, error: `macserial ha fallito: ${result.stderr.slice(0, 200)}` }
  }
  const first = result.stdout.split('\n').map((line) => line.trim()).find((line) => line.includes('|'))
  if (!first) {
    return { info: fallback, generated: false, error: 'Output macserial non riconosciuto' }
  }
  const [serial, mlb] = first.split('|').map((part) => part.trim())
  if (!serial || !mlb) {
    return { info: fallback, generated: false, error: 'Output macserial incompleto' }
  }
  return { info: { model, serial, mlb, uuid: randomUUID().toUpperCase() }, generated: true }
}

export interface ValidationResult {
  ok: boolean
  skipped: boolean
  output: string
}

/** Esegue ocvalidate sul config.plist generato. */
export async function validateConfig(toolPath: string | null, configPath: string): Promise<ValidationResult> {
  if (!toolPath) return { ok: false, skipped: true, output: 'ocvalidate non disponibile' }
  const result = await run(toolPath, [configPath], 30_000)
  const output = `${result.stdout}\n${result.stderr}`.trim()
  const clean = /no issues found/i.test(output)
  return { ok: result.code === 0 && clean, skipped: false, output }
}
