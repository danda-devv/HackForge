import type { BuildCheck, CompatReport, HardwareProfile, InstallerSummary } from '../../shared/types'
import type { MacOsRelease } from '../compat/releases'
import type { SerialInfo } from '../opencore/config'

export interface InstructionsInput {
  profile: HardwareProfile
  release: MacOsRelease
  report: CompatReport
  openCoreVersion: string | null
  efiPath: string
  kexts: string[]
  drivers: string[]
  ssdts: string[]
  checks: BuildCheck[]
  serial: SerialInfo
  bootArgs: string
  notes: string[]
  usbDevice: string | null
  configSha256: string | null
  /** Installer scaricato nel passo 05, se presente. */
  installer?: InstallerSummary | null
}

const LINE = '='.repeat(78)
const THIN = '-'.repeat(78)

export function buildInstructions(input: InstructionsInput): string {
  const { profile, release, report } = input
  const issues = report.issues.filter((item) => item.severity !== 'info')
  const replacements = report.issues.filter((item) => item.replacement)
  const date = new Date().toLocaleString('it-IT')
  const installer = input.installer ?? null
  const isAmd = /amd/i.test(profile.cpu.vendor)
  const installerVersion = release.name.replace(/^macOS\s*/, '')

  const installerSection = installer?.engine === 'local' && installer.localPath
    ? `HackForge userà l'installer che hai già sul PC, senza riscaricarlo:
  ${installer.localPath}
${installer.detectedVersion ? `Versione riconosciuta dal nome: ${installer.detectedVersion}\n` : ''}\nPer creare la chiavetta avviabile:
  - .app o .pkg di InstallAssistant: serve macOS, poi
      sudo /Applications/Install\\ macOS\\ ${installerVersion}.app/Contents/Resources/createinstallmedia --volume /Volumes/CHIAVETTA
  - .iso o .dmg di un installer completo: scrivilo su USB con balenaEtcher, oppure
      sudo dd if="<file>" of=/dev/rdiskN bs=4m   (controlla il disco con diskutil list)
  - da Windows/Linux la via più semplice resta il recovery di macrecovery (passo 05).
`
    : installer?.recoveryDir
    ? `HackForge ha scaricato il recovery Apple con macrecovery in:
  ${installer.recoveryDir}

Lo script USB copia la cartella com.apple.recovery.boot nella radice della
partizione FAT32 della chiavetta. Se vuoi farlo a mano:

  cp -R "${installer.recoveryDir}" /Volumes/CHIAVETTA/

Avvio e installazione:
  1) Inserisci la chiavetta e avvia dal dispositivo USB (F12/F11/F8 a seconda del BIOS).
  2) Nel menu di OpenCore scegli "macOS Base System" (recovery Apple).
  3) Se non compare, controlla che com.apple.recovery.boot sia nella radice della
     partizione FAT32 e che la EFI sia in /EFI.
  4) Utility Disco: seleziona il disco di destinazione, "Inizializza" in APFS (schema GPT).
  5) Installa macOS ${installerVersion}. Il resto del sistema viene scaricato da Apple:
     serve una connessione internet (Ethernet o Wi-Fi supportato).
  6) Il PC si riavvierà più volte: scegli sempre OpenCore e la voce
     "macOS Installer" finché non appare il disco macOS.
  7) Al primo avvio completa la configurazione senza accedere a iCloud.

Nota: macrecovery scarica il recovery più recente messo a disposizione da Apple
per la BoardID usata, non necessariamente ${release.name}. Per una versione
diversa usa gibMacOS dal passo 05.
`
    : installer
      ? `HackForge ha scaricato l'installer completo Apple con gibMacOS in:
  ${installer.outputDir}

File principali: ${installer.artifacts.join(', ') || 'pacchetti Apple'}

Questa cartella NON è una chiavetta avviabile: contiene i pacchetti installer.
Per creare il supporto serve macOS (o Windows solo fino a Catalina):
  - macOS: apri InstallAssistant.pkg, poi
      sudo /Applications/Install\\ macOS\\ ${installerVersion}.app/Contents/Resources/createinstallmedia --volume /Volumes/CHIAVETTA
  - Windows/Linux: per hackintosh è più pratico il recovery di macrecovery,
    scaricabile dal passo 05, che OpenCore avvia direttamente.
`
      : `Nessun installer scaricato da HackForge. Dal passo 05 puoi scegliere:
  - macrecovery: recovery Apple (~1 GB), si avvia da OpenCore senza bisogno di un Mac
  - gibMacOS: installer completo della versione scelta (molti GB)

In alternativa, su un Mac:
  sudo /Applications/Install\\ macOS\\ ${installerVersion}.app/Contents/Resources/createinstallmedia --volume /Volumes/CHIAVETTA

Senza un supporto installante la EFI non può installare macOS.
`

  return `${LINE}
HACKFORGE — ISTRUZIONI PER ${release.name.toUpperCase()}
${LINE}
Generato il: ${date}
Macchina:    ${profile.label}
Fingerprint: ${profile.fingerprint}
Sistema:     ${profile.os === 'windows' ? 'Windows' : 'Linux'} · ${profile.laptop ? 'portatile' : 'desktop'}
OpenCore:    ${input.openCoreVersion ?? 'sconosciuta'}
SMBIOS:      ${input.serial.model}  (seriale ${input.serial.serial})

Percorso EFI: ${input.efiPath}
${input.usbDevice ? `Chiavetta USB: ${input.usbDevice}` : 'Chiavetta USB: non specificata (usa lo script generato)'}

${LINE}
1. COSA È STATO PREPARATO
${LINE}
Kext (${input.kexts.length}):
${input.kexts.map((name) => `  - ${name}`).join('\n') || '  (nessuno)'}

Driver UEFI: ${input.drivers.join(', ') || '(nessuno)'}
Tabelle ACPI: ${input.ssdts.join(', ') || '(nessuna)'}
Boot args:   ${input.bootArgs}
SHA-256 config.plist: ${input.configSha256 ?? 'n/d'}

Diagnostica: AppleDebug + ApplePanic + Target 67 sempre attivi: i log di OpenCore
             e del kernel panic vengono scritti nella radice della partizione EFI.

${LINE}
2. IMPOSTAZIONI BIOS/UEFI DA CONTROLLARE PRIMA DI AVVIARE
${LINE}
  [ ] Avvio UEFI attivo, CSM disattivato
  [ ] Secure Boot DISATTIVATO
  [ ] Fast Boot disattivato
  [ ] VT-d disattivato (oppure DisableIoMapper nel config)
  [ ] Dischi in modalità AHCI (non RAID/RST)
  [ ] Above 4G Decoding attivo
  [ ] XHCI Hand-off attivo
  [ ] Serial/COM Port disattivato, se possibile
  [ ] CFG Lock disattivato, se il BIOS lo permette

${LINE}
3. PREPARARE LA CHIAVETTA
${LINE}
La EFI pronta è in:
  ${input.efiPath}

Puoi copiarla sulla partizione EFI (FAT32, almeno 200 MB) della chiavetta:
  - Windows: usa lo script "prepara-usb.ps1" generato da HackForge (PowerShell da amministratore)
  - Linux:   usa lo script "prepara-usb.sh" generato da HackForge (sudo)
Gli script cancellano la chiavetta selezionata e chiedono una conferma digitata.
Se hai scaricato il recovery dal passo 05, lo script crea una partizione FAT32 da
4 GB e copia anche com.apple.recovery.boot nella radice della chiavetta.

Se la chiavetta ha già una EFI, copia solo la cartella EFI al suo interno.

${LINE}
4. INSTALLARE MACOS
${LINE}
${installerSection}
${LINE}
5. PORTARE LA EFI DALLA CHIAVETTA AL DISCO (copia e incolla)
${LINE}
Dopo che macOS si è avviato, apri Terminale e incolla questi comandi uno alla volta.
Sostituisci diskXsY con i numeri corretti: li vedi con "diskutil list".

  diskutil list

  # 1) Monta la EFI della CHIAVETTA (es. disk3s1)
  sudo diskutil mount disk3s1

  # 2) Monta la EFI del DISCO INTERNO dove hai installato macOS (es. disk0s1)
  sudo diskutil mount disk0s1

  # 3) Copia la cartella EFI nella EFI del disco interno.
  #    Se il volume della chiavetta si chiama "EFI" e quello del disco "EFI 1":
  sudo cp -R "/Volumes/EFI/EFI" "/Volumes/EFI 1/"

  # 4) Verifica che OpenCore sia al suo posto
  ls -la "/Volumes/EFI 1/EFI/BOOT/BOOTx64.efi"
  ls -la "/Volumes/EFI 1/EFI/OC/OpenCore.efi"

  # 5) Imposta l'avvio su OpenCore
  sudo bless --mount "/Volumes/EFI 1" --setBoot --file "/Volumes/EFI 1/EFI/BOOT/BOOTx64.efi"

  # 6) Smonta i volumi
  sudo diskutil unmount disk3s1
  sudo diskutil unmount disk0s1

Se i nomi dei volumi sono diversi, adatta i percorsi: \`ls /Volumes\` mostra quelli montati.
Dopo il riavvio, rimuovi la chiavetta e verifica che il sistema parta dal disco interno.

${LINE}
6. AVVISI DI COMPATIBILITÀ
${LINE}
${issues.length === 0 ? 'Nessun avviso rilevante.' : issues.map((item) => `[${item.severity.toUpperCase()}] ${item.title}\n    ${item.detail}${item.workaround ? `\n    Workaround: ${item.workaround}` : ''}`).join('\n\n')}

${replacements.length > 0 ? `\nComponenti da sostituire (consigliati):\n${replacements.map((item) => `  - ${item.replacement!.product}: ${item.replacement!.why} ${item.replacement!.priceHint ? `(${item.replacement!.priceHint})` : ''}`).join('\n')}` : ''}

${LINE}
7. CONTROLLI ESEGUITI SULLA EFI
${LINE}
${input.checks.map((check) => `[${check.status.toUpperCase().padEnd(4)}] ${check.label}: ${check.detail}`).join('\n')}

${input.notes.length > 0 ? `\nNote:\n${input.notes.map((note) => `  - ${note}`).join('\n')}` : ''}

${isAmd ? `${LINE}
APPROFONDIMENTO · CPU AMD: PATCH VANILLA GIÀ INCLUSE
${LINE}
HackForge ha scaricato le patch kernel di AMD-OSX/AMD_Vanilla e le ha scritte in
Kernel > Patch, con il numero di core fisici già impostato (${input.profile.cpu.cores}).
Sono universali per 15h/16h/17h/19h e richiedono Kernel > Quirks >
ProvideCurrentCpuInfo = YES: è già attivo, non disattivarlo o il sistema non parte.
Non serve modificare a mano i byte della patch "cpuid_cores_per_package":
se cambi CPU rifai la EFI, così il conteggio viene ricalcolato.

` : ''}${LINE}
8. PRIMO AVVIO E PROBLEMI COMUNI
${LINE}
  - Schermo nero dopo la mela: aggiungi/rimuovi agdpmod=pikera nei boot-args.
  - Blocco su "PCI configuration begin": controlla DisableIoMapper e VT-d.
  - Riavvio immediato: avvia in verbose (-v) e leggi l'ultima riga.
  - Reset NVRAM dal menu OpenCore se le impostazioni non vengono salvate.
  - Audio assente: cambia alcid=N nei boot-args (1, 2, 3, 11, 12...).
  - Wi-Fi assente: verifica la scheda e il kext indicato nella sezione 6.
  - USB non funzionanti: crea la mappa con USBToolBox.

Serial e iCloud:
  Il seriale ${input.serial.serial} è stato generato per il modello ${input.serial.model}.
  Prima di usare iCloud/iMessage verifica che sia valido con GenSMBIOS e che il modello
  scelto non sia già in uso. Non condividere questo file: contiene il tuo seriale.

${LINE}
9. PANIC E LOG DI DIAGNOSTICA (SEMPRE ATTIVI)
${LINE}
Questa EFI lascia accesi AppleDebug, ApplePanic e il log su file di OpenCore
(Misc > Debug > AppleDebug, ApplePanic, Target = 67) e lascia l'elenco dei kext
nel panic log (Kernel > Quirks > PanicNoKextDump = NO). A ogni avvio, nella radice
della partizione EFI (la stessa che contiene la cartella /EFI), trovi:

  opencore-AAAA-MM-GG-HHMMSS.txt   log di OpenCore: quirk, kext, driver, ACPI
  panic-AAAA-MM-GG-HHMMSS.txt      kernel panic di macOS, con stack trace

Il panic log è leggibile solo se restano i simboli: i boot-args contengono
keepsyms=1 e debug=0x100, non rimuoverli finché la macchina non è stabile.

Se la macchina va in kernel panic:
  1) riavvia dalla chiavetta e NON cancellare i file nella radice della ESP;
  2) monta la ESP come al punto 5 e copia panic-*.txt e opencore-*.txt sul
     desktop, oppure riporta la chiavetta sul PC;
  3) leggi la prima riga "panic(cpu ...)" e la sezione "Kernel Extensions in
     backtrace": indicano il componente da correggere.

Cause tipiche e primo intervento:
  - panic su Lilu/WhateverGreen -> aggiorna o rimuovi quel kext;
  - panic su AppleACPIPlatform o PCI -> DisableIoMapper, VT-d, SSDT;
  - panic su AppleIntelCpuPowerManagement -> AppleXcpmCfgLock e SSDT-PLUG;
  - panic su IOUSBHostFamily -> crea la mappa USB con USBToolBox;
  - panic dopo il login su GPU -> agdpmod=pikera e WhateverGreen aggiornati.

Conserva questi file: contengono boot-args, kext caricati e stack trace, cioè
tutto quello che serve per capire un avvio fallito.

${THIN}
HackForge non è affiliato ad Apple. Usa macOS solo su hardware che possiedi legalmente.
Conserva questo file: contiene la configurazione completa della tua macchina.
${LINE}
`
}
