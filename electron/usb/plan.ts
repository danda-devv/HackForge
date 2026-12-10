import type { HardwareProfile, PartitionOptions, PartitionPlan } from '../../shared/types'

function bashUsbScript(device: string, efiPath: string): string {
  return `#!/usr/bin/env bash
# HackForge — prepara la chiavetta USB per l'installer macOS.
# Uso: sudo ./prepara-usb.sh ${device}
set -euo pipefail

DEV="\${1:-${device}}"
EFI_SRC="${efiPath}"
PART_SIZE_MB="__PART_SIZE_MB__"
RECOVERY_SRC="__RECOVERY_SRC__"

cat <<'WARN'
ATTENZIONE: questo script CANCELLA completamente il dispositivo indicato.
Controlla che sia davvero la chiavetta USB e non un disco con dati.
WARN
echo "Dispositivo: $DEV"
lsblk -o NAME,MODEL,SIZE,TRAN,MOUNTPOINT "$DEV" || true
read -r -p "Scrivi FORMAT per continuare: " answer
[[ "$answer" == "FORMAT" ]] || { echo "Annullato."; exit 1; }
[[ $EUID -eq 0 ]] || { echo "Esegui con sudo."; exit 1; }
[[ -d "$EFI_SRC" ]] || { echo "Cartella EFI non trovata: $EFI_SRC"; exit 1; }
[[ "$DEV" == /dev/* ]] || { echo "Percorso dispositivo non valido: $DEV"; exit 1; }

wipefs -a "$DEV"
sgdisk --zap-all "$DEV"
# Partizione FAT32: EFI + eventuale recovery macOS
sgdisk -n 1:0:+\${PART_SIZE_MB}M -t 1:EF00 -c 1:HACKFORGE "$DEV"
partprobe "$DEV" || true
sleep 1
mkfs.vfat -F32 -n HACKFORGE "\${DEV}1"

MNT="$(mktemp -d)"
mount "\${DEV}1" "$MNT"
mkdir -p "$MNT/EFI"
cp -R "$EFI_SRC/." "$MNT/EFI/"
if [[ -n "$RECOVERY_SRC" ]]; then
  [[ -d "$RECOVERY_SRC" ]] || { echo "Cartella recovery non trovata: $RECOVERY_SRC"; exit 1; }
  echo "Copio il recovery macOS…"
  cp -R "$RECOVERY_SRC" "$MNT/com.apple.recovery.boot"
fi
sync
umount "$MNT"
rmdir "$MNT"
echo "Fatto: la chiavetta $DEV è pronta."
echo "EFI in /EFI, recovery in /com.apple.recovery.boot (se scaricato)."
`
}

function powershellUsbScript(diskNumber: string, efiPath: string): string {
  return `# HackForge — prepara la chiavetta USB per l'installer macOS.
# Esegui PowerShell come AMMINISTRATORE dalla cartella che contiene la EFI.
param(
  [int]$DiskNumber = ${diskNumber || '1'}
)

$ErrorActionPreference = 'Stop'
$EfiSource = "${efiPath.replace(/\\/g, '\\\\')}"
$PartSizeMB = __PART_SIZE_MB__
$RecoverySource = "__RECOVERY_SRC__"

Write-Host "ATTENZIONE: questo script CANCELLA completamente il disco $DiskNumber." -ForegroundColor Red
Get-Disk -Number $DiskNumber | Format-List Number,FriendlyName,Size,BusType,IsBoot,IsSystem
$confirm = Read-Host "Scrivi FORMAT per continuare"
if ($confirm -ne 'FORMAT') { Write-Host 'Annullato.'; exit 1 }

$disk = Get-Disk -Number $DiskNumber
if ($disk.IsBoot -or $disk.IsSystem) { throw 'Rifiuto: è il disco di sistema.' }
if (-not (Test-Path (Join-Path $EfiSource 'BOOT\\BOOTx64.efi'))) {
  throw "EFI non valida: manca BOOTx64.efi in $EfiSource"
}

Clear-Disk -Number $DiskNumber -RemoveData -RemoveOEM -Confirm:$false
$part = New-Partition -DiskNumber $DiskNumber -Size ($PartSizeMB * 1MB) -AssignDriveLetter
Format-Volume -Partition $part -FileSystem FAT32 -NewFileSystemLabel 'HACKFORGE' -Confirm:$false
$letter = (Get-Partition -DiskNumber $DiskNumber -PartitionNumber 1).DriveLetter

New-Item -ItemType Directory -Force -Path "\${letter}:\\" | Out-Null
Copy-Item -Recurse -Force $EfiSource "\${letter}:\\EFI"
if ($RecoverySource -and (Test-Path $RecoverySource)) {
  Write-Host "Copio il recovery macOS..."
  Copy-Item -Recurse -Force $RecoverySource "\${letter}:\\com.apple.recovery.boot"
}

Write-Host "Fatto: EFI copiata in \${letter}:\\EFI" -ForegroundColor Green
Write-Host "Recovery: \${letter}:\\com.apple.recovery.boot (se scaricato)."
`
}

function shrinkCommands(options: PartitionOptions): { windows: string; linux: string; target: string; currentGb: number } {
  const partition =
    options.target.children.find(
      (child) => child.device === options.shrinkPartition || child.name === options.shrinkPartition
    ) ?? options.target.children.find((child) => child.mountpoint)
  const target = partition?.device ?? options.shrinkPartition ?? '<PARTIZIONE_DA_RIDURRE>'
  const currentGb = partition?.sizeGb ?? 0
  const newGb = currentGb > 0 ? Math.max(1, currentGb - options.macosSizeGb) : 0
  const letter = (partition?.mountpoint ?? '').replace(/:\\?$/, '') || 'C'

  const windows = newGb
    ? `# PowerShell come amministratore
$part = Get-Partition -DriveLetter ${letter}
$shrink = ${options.macosSizeGb}GB
Resize-Partition -DriveLetter ${letter} -Size ($part.Size - $shrink)
Get-Partition -DriveLetter ${letter}`
    : `# PowerShell come amministratore — sostituisci DATA la lettera e lo spazio
Resize-Partition -DriveLetter C -Size ((Get-Partition -DriveLetter C).Size - ${options.macosSizeGb}GB)`

  const sizeK = newGb ? `${Math.floor(newGb * 1024 * 1024)}K` : '<DIMENSIONE_IN_KB>'
  const linux = `# Riduci il filesystem e poi la partizione (BACKUP PRIMA!)
sudo umount ${target}
sudo e2fsck -f ${target}
sudo resize2fs ${target} ${sizeK}
sudo parted ${options.target.device} ---pretend-input-tty resizepart ${target.replace(/.*[^0-9]/, '')} ${newGb || '<FINE_GB>'}GB
sudo partprobe ${options.target.device}`

  return { windows, linux, target, currentGb }
}

export function buildPartitionPlan(profile: HardwareProfile, options: PartitionOptions): PartitionPlan {
  const warnings: string[] = []
  const summary: string[] = []
  const steps: PartitionPlan['steps'] = []
  const disk = options.target
  const usedGb = disk.children.reduce((total, child) => total + child.sizeGb, 0)
  const freeGb = Math.max(0, Math.round((disk.sizeGb - usedGb) * 10) / 10)
  const shrink = shrinkCommands(options)
  const usbDevice = options.usb?.device ?? ''

  summary.push(`Disco di destinazione: ${disk.model} (${disk.device}) — ${disk.sizeGb} GB`)
  summary.push(`Spazio non allocato attuale: ${freeGb} GB`)
  summary.push(`Spazio richiesto per macOS: ${options.macosSizeGb} GB`)
  summary.push(`Avvio: ${options.bootMode === 'single' ? 'solo macOS' : options.bootMode === 'dual' ? 'dual boot' : 'triple boot'} (${options.existingOs})`)
  summary.push(`Chiavetta USB: ${options.usb ? `${options.usb.model} (${options.usb.device})` : 'non selezionata'}`)

  if (disk.isSystem) {
    warnings.push('Il disco scelto contiene il sistema attuale: un errore di partizionamento può rendere il PC non avviabile. Fai un backup completo.')
  }
  if (options.macosSizeGb < 40) {
    warnings.push('Meno di 40 GB per macOS sono pochi: l’installer e gli aggiornamenti richiedono spazio. Consigliati almeno 60-80 GB.')
  }
  if (options.bootMode !== 'single' && options.macosSizeGb + usedGb > disk.sizeGb) {
    warnings.push('La somma delle partizioni supera la capacità del disco: riduci lo spazio per macOS o libera spazio.')
  }
  if (!options.usb) {
    warnings.push('Nessuna chiavetta USB selezionata: lo script conterrà un dispositivo segnaposto da modificare.')
  }
  warnings.push('La riduzione di una partizione è irreversibile senza backup: HackForge genera solo i comandi, non li esegue da sola.')

  if (freeGb >= options.macosSizeGb) {
    steps.push({
      title: 'Usa lo spazio già libero',
      detail: `Ci sono ${freeGb} GB non allocati: non serve ridimensionare nulla. In Utility Disco crea un contenitore APFS da ${options.macosSizeGb} GB.`,
      destructive: false
    })
  } else {
    steps.push({
      title: 'Riduci la partizione esistente',
      detail: `Riduci ${shrink.target} di ${options.macosSizeGb} GB (da ${shrink.currentGb || '?'} GB a circa ${Math.max(1, shrink.currentGb - options.macosSizeGb)} GB).`,
      command: process.platform === 'win32' ? shrink.windows : shrink.linux,
      destructive: true
    })
  }

  steps.push({
    title: 'Crea il contenitore APFS',
    detail: 'Avvia l’installer macOS, apri Utility Disco, seleziona lo spazio libero e crea un volume APFS nominato "macOS".',
    destructive: false
  })
  steps.push({
    title: 'Prepara la chiavetta',
    detail: `Scrivi EFI e recovery su ${usbDevice || 'la chiavetta'}: se hai scaricato macOS dal passo 05, lo script copia anche com.apple.recovery.boot (partizione da 4 GB).`,
    command: process.platform === 'win32' ? 'powershell -ExecutionPolicy Bypass -File .\\prepara-usb.ps1' : 'sudo ./prepara-usb.sh',
    destructive: true
  })

  const usbScript = process.platform === 'win32'
    ? powershellUsbScript(options.usb?.id ?? '', '')
    : bashUsbScript(usbDevice, '')

  if (profile.laptop) {
    warnings.push('Portatile: dopo l’installazione serviranno mappatura USB, batteria e backlight; alcune funzioni potrebbero non essere disponibili.')
  }

  return {
    summary,
    steps,
    warnings,
    usbScript,
    diskScript: process.platform === 'win32' ? shrink.windows : shrink.linux,
    freeSpaceGb: freeGb
  }
}

/**
 * Lo script definitivo viene generato quando il percorso EFI è noto; se è
 * stato scaricato un recovery, la partizione cresce e viene copiato anche
 * com.apple.recovery.boot nella radice della chiavetta.
 */
export function finalizeUsbScript(
  script: string,
  efiPath: string,
  device: string,
  recoveryDir?: string | null
): string {
  const windowsPath = efiPath.replace(/\\/g, '\\\\')
  const recovery = (recoveryDir ?? '').trim()
  const partSizeMb = recovery ? 4096 : 300
  const recoveryBash = recovery.replace(/"/g, '\\"')
  const recoveryWindows = recovery.replace(/\\/g, '\\\\').replace(/"/g, '`"')

  return script
    .replace(/EFI_SRC="[^"]*"/, () => `EFI_SRC="${efiPath.replace(/"/g, '\\"')}"`)
    .replace(/\$EfiSource = "[^"]*"/, () => `$EfiSource = "${windowsPath}"`)
    .replace(/DEV="\$\{1:-[^}]*\}"/, () => `DEV="\${1:-${device || '/dev/sdX'}}"`)
    .replace(/\[int\]\$DiskNumber = \d*/, () => `[int]$DiskNumber = ${device ? device.replace(/\D/g, '') || '1' : '1'}`)
    .replace(/PART_SIZE_MB="[^"]*"/, () => `PART_SIZE_MB="${partSizeMb}"`)
    .replace(/RECOVERY_SRC="[^"]*"/, () => `RECOVERY_SRC="${recoveryBash}"`)
    .replace(/\$PartSizeMB = [^\n]*/, () => `$PartSizeMB = ${partSizeMb}`)
    .replace(/\$RecoverySource = "[^"]*"/, () => `$RecoverySource = "${recoveryWindows}"`)
}

