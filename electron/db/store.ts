import initSqlJs from 'sql.js'
import type { BindParams, Database } from 'sql.js'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { BuildCheck, BuildRecord, HardwareProfile, MachineRecord } from '../../shared/types'

export interface StoreOptions {
  file: string
  wasmPath: string
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS machines (
  id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  os TEXT NOT NULL,
  profile_json TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS builds (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  macos_version TEXT NOT NULL,
  macos_name TEXT NOT NULL,
  opencore_version TEXT NOT NULL,
  efi_path TEXT NOT NULL,
  instructions_path TEXT NOT NULL,
  kexts_json TEXT NOT NULL,
  checks_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (machine_id) REFERENCES machines(id)
);
CREATE INDEX IF NOT EXISTS idx_builds_machine ON builds(machine_id);
CREATE TABLE IF NOT EXISTS module_cache (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  url TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  path TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
`

type Row = Record<string, unknown>

function str(row: Row, key: string): string {
  const value = row[key]
  return typeof value === 'string' ? value : ''
}

function buildFromRow(row: Row): BuildRecord {
  let kexts: string[] = []
  let checks: BuildCheck[] = []
  try {
    kexts = JSON.parse(str(row, 'kexts_json')) as string[]
  } catch {
    kexts = []
  }
  try {
    checks = JSON.parse(str(row, 'checks_json')) as BuildCheck[]
  } catch {
    checks = []
  }
  return {
    id: str(row, 'id'),
    machineId: str(row, 'machine_id'),
    macosVersion: str(row, 'macos_version'),
    macosName: str(row, 'macos_name'),
    openCoreVersion: str(row, 'opencore_version'),
    efiPath: str(row, 'efi_path'),
    instructionsPath: str(row, 'instructions_path'),
    kexts,
    checks,
    status: str(row, 'status'),
    createdAt: str(row, 'created_at')
  }
}

export class Store {
  private readonly db: Database
  private readonly file: string

  private constructor(db: Database, file: string) {
    this.db = db
    this.file = file
  }

  static async open(options: StoreOptions): Promise<Store> {
    if (!existsSync(options.wasmPath)) {
      throw new Error(
        `sql-wasm.wasm non trovato in ${options.wasmPath}. Esegui "npm install" (script postinstall) o reinstalla l’app.`
      )
    }
    const wasmBinary = await readFile(options.wasmPath)
    const SQL = await initSqlJs({ wasmBinary } as never)
    let db: Database
    if (existsSync(options.file)) {
      db = new SQL.Database(await readFile(options.file))
    } else {
      await mkdir(dirname(options.file), { recursive: true })
      db = new SQL.Database()
    }
    db.run(SCHEMA)
    const store = new Store(db, options.file)
    await store.persist()
    return store
  }

  private rows(sql: string, params: BindParams = []): Row[] {
    const result = this.db.exec(sql, params)
    if (!result[0]) return []
    const { columns, values } = result[0]
    return values.map((value) => {
      const row: Row = {}
      columns.forEach((column, index) => {
        row[column] = value[index]
      })
      return row
    })
  }

  private async persist(): Promise<void> {
    await writeFile(this.file, Buffer.from(this.db.export()))
  }

  private machineFromRow(row: Row): MachineRecord {
    const id = str(row, 'id')
    return {
      id,
      fingerprint: str(row, 'fingerprint'),
      label: str(row, 'label'),
      os: str(row, 'os') as MachineRecord['os'],
      firstSeen: str(row, 'first_seen'),
      lastSeen: str(row, 'last_seen'),
      buildCount: Number(row.build_count ?? 0),
      latestBuild: null
    }
  }

  async upsertMachine(profile: HardwareProfile): Promise<MachineRecord> {
    const now = new Date().toISOString()
    const existing = this.rows('SELECT * FROM machines WHERE fingerprint = ?', [profile.fingerprint])[0]
    let id: string
    if (existing) {
      id = str(existing, 'id')
      this.db.run('UPDATE machines SET label = ?, last_seen = ?, profile_json = ? WHERE id = ?', [
        profile.label,
        now,
        JSON.stringify(profile),
        id
      ])
    } else {
      id = randomUUID()
      this.db.run(
        'INSERT INTO machines (id, fingerprint, label, os, profile_json, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, profile.fingerprint, profile.label, profile.os, JSON.stringify(profile), now, now]
      )
    }
    await this.persist()
    return this.getMachine(id).machine
  }

  async recordBuild(input: {
    machineId: string
    macosVersion: string
    macosName: string
    openCoreVersion: string
    efiPath: string
    instructionsPath: string
    kexts: string[]
    checks: BuildCheck[]
    status: string
  }): Promise<BuildRecord> {
    const id = randomUUID()
    const createdAt = new Date().toISOString()
    this.db.run(
      `INSERT INTO builds (id, machine_id, macos_version, macos_name, opencore_version, efi_path, instructions_path, kexts_json, checks_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.machineId,
        input.macosVersion,
        input.macosName,
        input.openCoreVersion,
        input.efiPath,
        input.instructionsPath,
        JSON.stringify(input.kexts),
        JSON.stringify(input.checks),
        input.status,
        createdAt
      ]
    )
    await this.persist()
    const row = this.rows('SELECT * FROM builds WHERE id = ?', [id])[0]
    if (!row) throw new Error('Build non salvata')
    return buildFromRow(row)
  }

  listMachines(): MachineRecord[] {
    const rows = this.rows(`
      SELECT m.*, (SELECT COUNT(*) FROM builds b WHERE b.machine_id = m.id) AS build_count
      FROM machines m ORDER BY m.last_seen DESC
    `)
    return rows.map((row) => {
      const machine = this.machineFromRow(row)
      machine.latestBuild = this.latestBuild(machine.id)
      return machine
    })
  }

  getMachine(id: string): { machine: MachineRecord; builds: BuildRecord[] } {
    const row = this.rows(
      `SELECT m.*, (SELECT COUNT(*) FROM builds b WHERE b.machine_id = m.id) AS build_count FROM machines m WHERE m.id = ?`,
      [id]
    )[0]
    if (!row) throw new Error('Macchina non trovata')
    const machine = this.machineFromRow(row)
    const builds = this.rows('SELECT * FROM builds WHERE machine_id = ? ORDER BY created_at DESC', [id]).map(buildFromRow)
    machine.latestBuild = builds[0] ?? null
    return { machine, builds }
  }

  private latestBuild(machineId: string): BuildRecord | null {
    const row = this.rows('SELECT * FROM builds WHERE machine_id = ? ORDER BY created_at DESC LIMIT 1', [machineId])[0]
    return row ? buildFromRow(row) : null
  }

  latestBuildForFingerprint(fingerprint: string): BuildRecord | null {
    const row = this.rows(
      `SELECT b.* FROM builds b JOIN machines m ON m.id = b.machine_id
       WHERE m.fingerprint = ? ORDER BY b.created_at DESC LIMIT 1`,
      [fingerprint]
    )[0]
    return row ? buildFromRow(row) : null
  }

  getBuild(id: string): BuildRecord | null {
    const row = this.rows('SELECT * FROM builds WHERE id = ?', [id])[0]
    return row ? buildFromRow(row) : null
  }

  close(): void {
    this.db.close()
  }
}
