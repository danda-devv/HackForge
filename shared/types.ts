// Tipi condivisi tra processo principale Electron e interfaccia React.

export type HostOs = 'linux' | 'windows' | 'macos' | 'unknown'
export type Severity = 'blocker' | 'warning' | 'info'
export type ComponentKind =
  | 'cpu'
  | 'gpu'
  | 'wifi'
  | 'ethernet'
  | 'audio'
  | 'storage'
  | 'usb'
  | 'firmware'
  | 'board'
  | 'other'

export interface CpuInfo {
  vendor: string
  model: string
  family: string
  /** Generazione Intel stimata (2 = Sandy Bridge, 14 = Meteor Lake) oppure null. */
  generation: number | null
  cores: number
  threads: number
  arch: string
  flags: string[]
}

export interface BoardInfo {
  vendor: string
  model: string
  productName: string
  biosVendor: string
  biosVersion: string
  biosDate: string
}

export interface FirmwareInfo {
  mode: 'uefi' | 'legacy' | 'unknown'
  secureBoot: boolean | null
}

export interface GpuInfo {
  vendor: string
  model: string
  pnpId: string
  vramGb: number | null
  driver: string
  integrated: boolean
}

export interface StorageInfo {
  device: string
  model: string
  sizeGb: number
  bus: string
  removable: boolean
  rotational: boolean
  mountpoints: string[]
}

export interface NetInfo {
  kind: 'ethernet' | 'wifi' | 'bluetooth' | 'other'
  vendor: string
  model: string
  pnpId: string
  driver: string
}

export interface AudioInfo {
  vendor: string
  model: string
  pnpId: string
}

export interface HardwareProfile {
  os: HostOs
  collectedAt: string
  cpu: CpuInfo
  board: BoardInfo
  firmware: FirmwareInfo
  memoryGb: number
  gpus: GpuInfo[]
  storage: StorageInfo[]
  network: NetInfo[]
  audio: AudioInfo[]
  usbControllers: string[]
  laptop: boolean
  /** Hash stabile dell'identità hardware: chiave del database. */
  fingerprint: string
  label: string
  warnings: string[]
  sources: Record<string, string>
}

export interface Replacement {
  product: string
  why: string
  priceHint?: string
}

export interface CompatIssue {
  id: string
  severity: Severity
  component: ComponentKind
  title: string
  detail: string
  affected?: string
  workaround?: string
  replacement?: Replacement
}

export type CompatStage = 'pre-flight' | 'pre-build' | 'post-build'

export interface CompatReport {
  versionId: string
  versionName: string
  stage: CompatStage
  issues: CompatIssue[]
  blockers: number
  warnings: number
  score: number
  verdict: 'go' | 'risky' | 'blocked'
  modules: ModulePlanEntry[]
}

export type ModuleKind = 'kext' | 'driver' | 'acpi' | 'tool'

export interface ModulePlanEntry {
  id: string
  name: string
  kind: ModuleKind
  reason: string
  required: boolean
  source: string
  /** Destinazione relativa a EFI/OC (es. Kexts/Lilu.kext). */
  dest?: string
  version?: string
}

export interface VersionOption {
  id: string
  name: string
  version: string
  year: number
  support: 'native' | 'community' | 'unsupported'
  supported: boolean
  recommended: boolean
  blockers: number
  warnings: number
  notes: string[]
}

export interface EnvInfo {
  platform: string
  hostOs: HostOs
  appVersion: string
  dataDir: string
  cacheDir: string
  ollama: {
    available: boolean
    url: string
    model: string
    models: string[]
    error?: string
  }
}

export interface AnalysisResult {
  profile: HardwareProfile
  cached: boolean
  machine: MachineRecord | null
}

export interface DriveInfo {
  device: string
  /** Numero disco (Windows) o nome kernel (Linux). */
  id: string
  model: string
  sizeGb: number
  removable: boolean
  bus: string
  mountpoints: string[]
  isSystem: boolean
  children: PartitionInfo[]
}

export interface PartitionInfo {
  name: string
  device: string
  sizeGb: number
  filesystem: string
  mountpoint: string
}

export interface PartitionOptions {
  target: DriveInfo
  usb: DriveInfo | null
  macosSizeGb: number
  efiSizeMb: number
  bootMode: 'single' | 'dual' | 'triple'
  existingOs: 'windows' | 'linux' | 'both' | 'none'
  shrinkPartition?: string
  filesystem: 'ntfs' | 'ext4' | 'xfs' | 'apfs' | 'unknown'
}

export interface PartitionPlan {
  summary: string[]
  steps: { title: string; detail: string; command?: string; destructive: boolean }[]
  warnings: string[]
  usbScript: string
  diskScript: string
  freeSpaceGb: number
}

export interface BuildCheck {
  id: string
  label: string
  status: 'pass' | 'warn' | 'fail'
  detail: string
}

export type InstallerEngine = 'macrecovery' | 'gibmacos' | 'local'

export interface InstallerPython {
  available: boolean
  command: string | null
  version: string | null
  hint: string
}

export interface InstallerEnv {
  python: InstallerPython
  downloadRoot: string
}

export interface InstallerRequest {
  engine: InstallerEngine
  macosVersionId: string
  /** Vuoto = cartella predefinita in Documenti/HackForge/installer. */
  outputDir: string
  /** Solo per engine 'local': installer già presente sul PC. */
  localPath?: string
}

export interface InstallerProgress {
  phase: 'tool' | 'download' | 'verify' | 'done'
  message: string
  percent: number
  level: 'info' | 'warn' | 'error' | 'ok'
}

export interface InstallerArtifact {
  name: string
  path: string
  sizeMb: number
}

export interface InstallerResult {
  ok: boolean
  engine: InstallerEngine
  outputDir: string
  /** Cartella da copiare nella radice della chiavetta (solo macrecovery). */
  recoveryDir: string | null
  /** File usato quando engine è 'local'. */
  localPath?: string | null
  /** Versione riconosciuta dal nome del file locale. */
  detectedVersion?: string | null
  artifacts: InstallerArtifact[]
  log: string[]
  error: string | null
}

/** Riferimento salvato nella build per istruzioni e script USB. */
export interface InstallerSummary {
  engine: InstallerEngine
  outputDir: string
  recoveryDir: string | null
  localPath?: string | null
  detectedVersion?: string | null
  artifacts: string[]
}

export interface BuildRequest {
  profile: HardwareProfile
  macosVersionId: string
  workspaceDir: string
  usbDevice: string | null
  /** Script USB generato nella fase di partizionamento, se presente. */
  usbScript?: string
  allowPartial: boolean
  /** Installer scaricato nel passo 05, se presente. */
  installer?: InstallerSummary | null
  /** Correzioni da applicare dopo l'analisi di un kernel panic. */
  overrides?: ConfigOverrides | null
}

/** Modifiche al config.plist usate per correggere un panic noto. */
export interface ConfigOverrides {
  bootArgs?: string[]
  kernelQuirks?: Record<string, boolean | number>
  booterQuirks?: Record<string, boolean | number>
  /** Kext da non includere nella nuova EFI. */
  removeKexts?: string[]
  /** Motivo leggibile delle modifiche. */
  reasons?: string[]
}

export interface PanicFix {
  id: string
  label: string
  quirkPath?: 'kernel' | 'booter'
  quirk?: { key: string; value: boolean | number }
  bootArg?: string
  removeKext?: string
}

export interface PanicFinding {
  id: string
  severity: 'blocker' | 'warning' | 'info'
  title: string
  detail: string
  /** Componente indicato dallo stack trace, se disponibile. */
  suspect?: string | null
  fixes: PanicFix[]
}

export interface PanicLogEntry {
  path: string
  fileName: string
  kind: 'panic' | 'opencore'
  modified: string
  sizeKb: number
  root: string
}

export interface PanicAnalysis {
  file: string
  fileName: string
  takenAt: string | null
  kernelVersion: string | null
  panicLine: string | null
  backtrace: string[]
  findings: PanicFinding[]
  confidence: 'alta' | 'media' | 'bassa'
}

export interface PanicScanResult {
  scannedRoots: string[]
  logs: PanicLogEntry[]
  panic: PanicAnalysis | null
  /** Correzioni pronte da passare a build(): rigenerano la EFI corretta. */
  overrides: ConfigOverrides | null
  error: string | null
}

export interface BuildProgress {
  phase: 'opencore' | 'kexts' | 'acpi' | 'config' | 'verify' | 'report' | 'done'
  message: string
  percent: number
  level: 'info' | 'warn' | 'error' | 'ok'
}

export interface BuildResult {
  ok: boolean
  efiPath: string | null
  instructionsPath: string | null
  openCoreVersion: string | null
  macosVersionId: string
  macosName: string
  kexts: string[]
  drivers: string[]
  checks: BuildCheck[]
  log: string[]
  efiSha256: string | null
  buildId: string | null
  reusedFrom: string | null
}

export interface BuildRecord {
  id: string
  machineId: string
  macosVersion: string
  macosName: string
  openCoreVersion: string
  efiPath: string
  instructionsPath: string
  kexts: string[]
  checks: BuildCheck[]
  status: string
  createdAt: string
}

export interface MachineRecord {
  id: string
  fingerprint: string
  label: string
  os: HostOs
  firstSeen: string
  lastSeen: string
  buildCount: number
  latestBuild: BuildRecord | null
}

export interface AiInsight {
  available: boolean
  model: string
  summary: string
  extraChecks: string[]
  error?: string
}

export interface HackForgeApi {
  env(): Promise<EnvInfo>
  analyze(): Promise<AnalysisResult>
  drives(): Promise<DriveInfo[]>
  history(): Promise<MachineRecord[]>
  machine(id: string): Promise<{ machine: MachineRecord; builds: BuildRecord[] }>
  versions(profile: HardwareProfile): Promise<VersionOption[]>
  evaluate(req: {
    profile: HardwareProfile
    versionId: string
    stage: CompatStage
    efiPath?: string
  }): Promise<CompatReport>
  advise(req: { profile: HardwareProfile; report: CompatReport; question?: string }): Promise<AiInsight>
  plan(req: { profile: HardwareProfile; options: PartitionOptions }): Promise<PartitionPlan>
  installerEnv(): Promise<InstallerEnv>
  installerStart(req: InstallerRequest): Promise<InstallerResult>
  installerPick(): Promise<InstallerResult | null>
  installerCancel(): Promise<void>
  build(req: BuildRequest): Promise<BuildResult>
  panicScan(req?: { path?: string }): Promise<PanicScanResult>
  reuse(req: { buildId: string; workspaceDir: string }): Promise<BuildResult>
  saveScript(req: { content: string; filename: string }): Promise<string | null>
  openPath(path: string): Promise<void>
  readText(path: string): Promise<string>
  onProgress(cb: (event: BuildProgress) => void): () => void
  onInstallerProgress(cb: (event: InstallerProgress) => void): () => void
}
