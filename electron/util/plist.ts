// Parser e serializzatore plist XML sufficienti per Info.plist dei kext e
// per generare il config.plist di OpenCore.

export type PlistValue =
  | string
  | number
  | boolean
  | PlistValue[]
  | { [key: string]: PlistValue }
  | { __data: string }

export function isData(value: PlistValue): value is { __data: string } {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && '__data' in value
}

export function dataValue(hex: string): { __data: string } {
  return { __data: hex.replace(/\s+/g, '').toUpperCase() }
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Estrae un valore da un frammento plist XML (dict, array, string, integer, ...). */
export function parsePlist(xml: string): PlistValue | null {
  const clean = xml.replace(/<!--[\s\S]*?-->/g, '')
  const start = clean.indexOf('<plist')
  const body = start >= 0 ? clean.slice(clean.indexOf('>', start) + 1) : clean
  const end = body.lastIndexOf('</plist>')
  const inner = end >= 0 ? body.slice(0, end) : body

  let pos = 0

  const skipSpace = (): void => {
    while (pos < inner.length && /\s/.test(inner[pos]!)) pos += 1
  }

  const readTag = (): { name: string; closing: boolean; selfClosing: boolean; raw: string } | null => {
    skipSpace()
    if (inner[pos] !== '<') return null
    const close = inner.indexOf('>', pos)
    if (close === -1) return null
    const raw = inner.slice(pos + 1, close)
    pos = close + 1
    const closing = raw.startsWith('/')
    const selfClosing = raw.endsWith('/')
    const name = raw.replace(/^\/?/, '').replace(/\/$/, '').split(/\s+/)[0] ?? ''
    return { name, closing, selfClosing, raw }
  }

  const readText = (): string => {
    const next = inner.indexOf('<', pos)
    const text = next === -1 ? inner.slice(pos) : inner.slice(pos, next)
    pos = next === -1 ? inner.length : next
    return decodeEntities(text)
  }

  const parseValue = (): PlistValue | null => {
    const tag = readTag()
    if (!tag) return null
    if (tag.closing) return parseValue()

    switch (tag.name) {
      case 'dict': {
        const dict: { [key: string]: PlistValue } = {}
        if (tag.selfClosing) return dict
        while (pos < inner.length) {
          const keyTag = readTag()
          if (!keyTag) break
          if (keyTag.name === '/dict' || (keyTag.closing && keyTag.name === 'dict')) break
          if (keyTag.name !== 'key') continue
          const key = readText().trim()
          const value = parseValue()
          if (value !== null) dict[key] = value
          // salta il </key> se presente
          skipSpace()
          if (inner.startsWith('</key>', pos)) pos += 6
        }
        return dict
      }
      case 'array': {
        const array: PlistValue[] = []
        if (tag.selfClosing) return array
        while (pos < inner.length) {
          skipSpace()
          if (inner.startsWith('</array>', pos)) {
            pos += 8
            break
          }
          const value = parseValue()
          if (value === null) break
          array.push(value)
        }
        return array
      }
      case 'string':
        return tag.selfClosing ? '' : readText()
      case 'integer': {
        const text = readText().trim()
        return Number.parseInt(text, 10) || 0
      }
      case 'real': {
        const text = readText().trim()
        return Number.parseFloat(text) || 0
      }
      case 'true':
        if (!tag.selfClosing) readText()
        return true
      case 'false':
        if (!tag.selfClosing) readText()
        return false
      case 'data': {
        const text = tag.selfClosing ? '' : readText()
        const hex = base64ToHex(text)
        return dataValue(hex || text.trim())
      }
      case 'plist':
        return parseValue()
      default:
        return null
    }
  }

  const result = parseValue()
  return result
}

function hexToBase64(hex: string): string {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '')
  if (clean.length % 2 !== 0) return ''
  return Buffer.from(clean, 'hex').toString('base64')
}

function base64ToHex(base64: string): string {
  const clean = base64.replace(/\s+/g, '')
  if (!clean) return ''
  try {
    return Buffer.from(clean, 'base64').toString('hex').toUpperCase()
  } catch {
    return ''
  }
}

function serializeValue(value: PlistValue, indent: string): string {
  const pad = indent
  if (isData(value)) {
    // I plist Apple codificano i dati in base64, non in esadecimale.
    const encoded = hexToBase64(value.__data)
    if (!encoded) return `${pad}<data></data>`
    const wrapped = encoded.replace(/(.{64})/g, '$1\n').trim()
    return `${pad}<data>\n${wrapped}\n${pad}</data>`
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}<array/>`
    const items = value.map((item) => serializeValue(item, `${pad}\t`)).join('\n')
    return `${pad}<array>\n${items}\n${pad}</array>`
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
    if (entries.length === 0) return `${pad}<dict/>`
    const items = entries
      .map(([key, item]) => `${pad}\t<key>${escapeXml(key)}</key>\n${serializeValue(item, `${pad}\t`)}`)
      .join('\n')
    return `${pad}<dict>\n${items}\n${pad}</dict>`
  }
  if (typeof value === 'boolean') return `${pad}<${value ? 'true' : 'false'}/>`
  if (typeof value === 'number') {
    return Number.isInteger(value) ? `${pad}<integer>${value}</integer>` : `${pad}<real>${value}</real>`
  }
  return `${pad}<string>${escapeXml(value)}</string>`
}

export function buildPlist(value: PlistValue, header: { comment?: string } = {}): string {
  const comment = header.comment ? `<!--\n${header.comment}\n-->\n` : ''
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
${comment}<plist version="1.0">
${serializeValue(value, '')}
</plist>
`
}

/** Cerca una chiave annidata con percorso puntato (es. "CFBundleIdentifier"). */
export function plistGet(value: PlistValue | null, path: string): PlistValue | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || isData(value)) return null
  let current: PlistValue = value
  for (const part of path.split('.')) {
    if (!current || typeof current !== 'object' || Array.isArray(current) || isData(current)) return null
    const next: PlistValue | undefined = (current as { [key: string]: PlistValue })[part]
    if (next === undefined) return null
    current = next
  }
  return current
}

export function plistString(value: PlistValue | null, path: string, fallback = ''): string {
  const found = plistGet(value, path)
  return typeof found === 'string' ? found : fallback
}

export function plistNumber(value: PlistValue | null, path: string, fallback = 0): number {
  const found = plistGet(value, path)
  return typeof found === 'number' ? found : fallback
}
