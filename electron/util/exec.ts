import { execFile } from 'node:child_process'

export interface CommandResult {
  code: number
  stdout: string
  stderr: string
}

const DEFAULT_TIMEOUT = 12_000

/**
 * Esegue un comando senza shell: nessuna interpolazione, nessun rischio di
 * injection quando i nomi dei dischi arrivano dal sistema.
 */
export function run(command: string, args: string[] = [], timeout = DEFAULT_TIMEOUT): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const code =
          error && typeof (error as NodeJS.ErrnoException & { code?: number }).code === 'number'
            ? ((error as unknown as { code: number }).code as number)
            : error
              ? 1
              : 0
        resolve({ code, stdout: stdout ?? '', stderr: stderr ?? '' })
      }
    )
  })
}

export async function runOk(command: string, args: string[] = [], timeout = DEFAULT_TIMEOUT): Promise<string | null> {
  const result = await run(command, args, timeout)
  if (result.code !== 0) return null
  const out = result.stdout.trim()
  return out.length > 0 ? out : null
}

export function parseJsonSafe<T>(input: string | null | undefined): T | null {
  if (!input) return null
  const start = input.indexOf('{')
  const startArray = input.indexOf('[')
  const from = start === -1 ? startArray : startArray === -1 ? start : Math.min(start, startArray)
  const text = from > 0 ? input.slice(from) : input
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

export function toNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''))
  return Number.isFinite(n) ? n : fallback
}

export function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) return value.trim()
  }
  return ''
}
