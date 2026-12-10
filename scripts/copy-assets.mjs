#!/usr/bin/env node
// Copia gli asset runtime (SQLite come WebAssembly) fuori da node_modules,
// così electron-builder li può includere come extraResources.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const source = join(root, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm')
const target = join(root, 'build-assets', 'sql-wasm.wasm')

if (!existsSync(source)) {
  console.warn('[hackforge] sql.js non ancora installato: salto la copia di sql-wasm.wasm')
  process.exit(0)
}

mkdirSync(dirname(target), { recursive: true })
copyFileSync(source, target)
console.log('[hackforge] sql-wasm.wasm copiato in build-assets/')
