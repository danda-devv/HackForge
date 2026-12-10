# HackForge

Assistente desktop per preparare una configurazione **OpenCore** (hackintosh) partendo dall'hardware reale
della macchina. Gira su **Linux e Windows**, non richiede cloud e usa un modello AI locale solo come
consulente: la compatibilità è decisa da un motore di regole deterministico.

![stack](https://img.shields.io/badge/Electron-React%20%2B%20TypeScript-1f2430) ![ai](https://img.shields.io/badge/AI-Ollama%20locale-cdf85f)

## Cosa fa

**Percorso rapido:** il pulsante *Prepara tutto* nella prima schermata esegue in sequenza analisi, piano
dischi, versione consigliata, compatibilità e build della EFI, e si ferma solo davanti a
un'incompatibilità bloccante (deroga da confermare). Alla fine apre la revisione: versione, kext, controlli,
percorso della EFI e `istruzioni.txt`. Ogni passo resta navigabile per chi vuole controllare o cambiare.

1. **Analizza la macchina** — CPU (vendor, generazione, flag), scheda madre, BIOS, firmware UEFI/legacy,
   Secure Boot, RAM, GPU, Wi-Fi/Ethernet/Bluetooth, audio e dischi.
   - Linux: `sysfs`, `/proc/cpuinfo`, `lspci -nn`, `lsblk -J`, efivars.
   - Windows: un'unica query PowerShell/CIM (`Win32_Processor`, `Win32_BaseBoard`, `Get-Disk`, …).
2. **Chiede come partizionare** — disco di destinazione, chiavetta USB, spazio per macOS (40–500 GB),
   single/dual/triple boot. Genera un piano con lo spazio da liberare e i comandi di ridimensionamento.
3. **Sceglie la versione macOS** in base all'analisi (da High Sierra a Tahoe 26). Le versioni con
   incompatibilità bloccanti sono disabilitate; quella consigliata è evidenziata.
4. **Verifica la compatibilità in più fasi** — CPU e istruzioni (SSE4.2/AVX2), GPU e accelerazione Metal,
   Wi-Fi, Ethernet, audio, storage, firmware, portatili. Per ogni problema indica un **ricambio compatibile**
   e chiede se proseguire.
5. **Prepara la EFI** — scarica OpenCore (release ufficiale), i kext precompilati dai rispettivi repository,
   le SSDT ufficiali, genera un `config.plist` su misura (quirk per generazione CPU, SMBIOS con seriale
   generato da `macserial`) e valida tutto con `ocvalidate`. Il piano kext è ampio (10–19 kext per macchina):
   oltre a Lilu/VirtualSMC/WhateverGreen/AppleALC include Wi-Fi Intel (`AirportItlwm` o `itlwm`), Broadcom
   (`AirportBrcmFixup`, `BrcmPatchRAM`), Ethernet Intel/Realtek/Atheros, `NVMeFix`, `RestrictEvents`,
   `FeatureUnlock`, sensori `RadeonSensor`, `CpuTscSync` per AMD/Xeon e i kext dei portatili
   (`SMCLightSensor`, `BrightnessKeys`, `RealtekCardReader`).
6. **Scarica macOS da Apple, in locale** — passo 05 della GUI: **macrecovery.py** (OpenCorePkg) scarica il
   recovery `com.apple.recovery.boot` (~1 GB), pronto da copiare sulla USB e avviare da OpenCore senza un Mac;
   **gibMacOS** scarica i pacchetti dell'installer completo per la versione scelta. Entrambi i tool sono
   eseguiti localmente con Python 3, con log e percentuale in tempo reale e pulsante Annulla.
   Se hai già un installer (`.pkg`, `.dmg`, `.iso` o `.app`), il terzo motore **Installer locale** lo usa
   senza riscaricare nulla e lo cita in `istruzioni.txt`.
7. **Scrive `istruzioni.txt`** — impostazioni del BIOS, avvio da USB, installazione e i comandi
   **copia-e-incolla** per spostare la EFI dalla chiavetta al disco interno. Se il recovery è stato
   scaricato, lo script USB crea una partizione FAT32 da 4 GB con EFI + `com.apple.recovery.boot`.
8. **Ricorda la macchina** — hardware e build finiscono in un database SQLite locale, indicizzati per
   fingerprint. Su una macchina identica la configurazione già validata si può riutilizzare subito.
9. **Raccoglie i log di un avvio fallito** — ogni EFI generata tiene sempre attivi `AppleDebug`,
   `ApplePanic` e `Target = 67` e non nasconde i kext nel panic log: nella radice della partizione EFI
   restano `opencore-*.txt` e `panic-*.txt`, con stack trace e kext caricati. `istruzioni.txt` spiega dove
   recuperarli e come leggere la causa.
10. **Diagnostica i kernel panic** — con la chiavetta inserita la sezione *Diagnostica panic* scansiona da
    sola le partizioni EFI, legge il `panic-*.txt` più recente, riconosce la causa (ACPI, power management,
    USB, GPU, NVMe, SMC, kext di terze parti) e propone le correzioni; con un clic **rigenera la EFI**
    applicando quirk, boot-args e kext esclusi, e la riverifica con `ocvalidate`.

## Screenshot

Il wizard, passo per passo.

| Analisi macchina | Compatibilità |
| --- | --- |
| ![Analisi della macchina: CPU, scheda madre, firmware e dischi](screenshots/passo-01-analisi.png) | ![Verifica di compatibilità: versioni, kext e avvisi](screenshots/passo-04-compatibilita.png) |

| Versione macOS | Installer pronto |
| --- | --- |
| ![Scelta della versione macOS consigliata](screenshots/passo-03-versione.png) | ![Installer macOS scaricato e pronto](screenshots/passo-05c-installer-pronto.png) |

| EFI pronta e verificata | Istruzioni e script USB |
| --- | --- |
| ![EFI pronta e verificata con ocvalidate](screenshots/passo-06c-efi-risultato.png) | ![Istruzioni con BIOS, USB e comandi](screenshots/passo-07-istruzioni.png) |

Le altre schermate (disco, download, avanzamento) sono in [`screenshots/`](screenshots/).

## Avvio

```bash
npm install
npm run dev      # sviluppo (Electron + Vite)
npm run build    # typecheck + bundle in out/
npm run dist     # pacchetti Linux (AppImage/deb) e Windows (nsis/portable)
```

Combinazioni hardware consigliate per i test, dalla più gestibile alla meno gestibile:
[`docs/matrici-test.md`](docs/matrici-test.md).

Requisiti: Node 20+, Linux o Windows per l'analisi hardware. Su macOS l'app si apre ma l'analisi è
disabilitata (è già un Mac). Per il download dell'installer serve **Python 3** (il passo resta opzionale:
la EFI si prepara anche senza).

### Modello AI locale (opzionale)

```bash
ollama serve
ollama run llama3.1
```

HackForge interroga `http://127.0.0.1:11434` (`/api/tags`, `/api/chat`). Variabili:
`HACKFORGE_OLLAMA_URL`, `HACKFORGE_OLLAMA_MODEL`. Se Ollama non è attivo l'app funziona comunque:
mostra solo l'analisi deterministica.

## Sicurezza

- L'app **non scrive mai sui dischi da sola**: l'analisi è in sola lettura e il partizionamento è un piano
  con comandi da eseguire manualmente.
- Gli script `prepara-usb.sh` / `prepara-usb.ps1` cancellano la chiavetta selezionata: chiedono di digitare
  `FORMAT`, rifiutano il disco di sistema e richiedono privilegi amministrativi. HackForge li genera ma non
  li esegue: la scrittura della chiavetta resta un'azione esplicita dell'utente.
- `istruzioni.txt` contiene il seriale SMBIOS generato: trattalo come dato personale.

## Cosa non fa (per scelta)

- **Non scrive le chiavette al posto tuo** e non avvia l'installazione: scarica i file Apple e genera gli
  script, la scrittura resta un'azione esplicita. Con gibMacOS l'installer completo richiede comunque
  `createinstallmedia` da macOS per diventare una USB avviabile; il recovery di macrecovery no.
- **Non aggira i limiti hardware.** Se una GPU non ha driver macOS, l'app lo dice e propone un ricambio;
  non inventa patch.
- **AMD**: le patch kernel AMD Vanilla (AMD-OSX/AMD_Vanilla) vengono scaricate e scritte in `Kernel.Patch`
  con il numero di core fisici già impostato; richiedono rete alla prima build, poi restano in cache.
- **Creazione USB reale** non è testata in CI: richiede una chiavetta fisica e permessi di root/amministratore.

## Verifica

```bash
npm run selftest              # 88 controlli offline su regole, config, EFI, istruzioni, installer e database
npx tsx scripts/selftest.ts --network   # build reale: OpenCore + kext, ocvalidate, tool installer
```

```bash
npx tsx scripts/matrix-audit.ts   # 10 combinazioni hardware: rischi di panic nella generazione
```

La modalità `--network` è stata eseguita su OpenCore 1.0.8 (100 controlli, 12 kext scaricati): `ocvalidate` risponde
*"Nessun problema rilevato nel config.plist"*. Scarica anche `macrecovery.py` e `gibMacOS`, verifica che
Python li esegua e che gibMacOS elenchi i pacchetti della versione scelta. Il self-test offline copre:
classificazione GPU (NVIDIA/AMD/Intel), limiti AVX2, scelta versione, kext per portatili, generazione plist,
dipendenze kext, struttura EFI, comandi per la EFI sul disco, script USB (con e senza recovery), istruzioni
installer, argomenti dei due tool e persistenza SQLite.

### Test in VM Linux

```bash
brew install qemu        # macOS: su macOS 26 non ci sono bottiglie, compila dai sorgenti
./scripts/vm-test.sh     # Ubuntu cloud + wizard completo, screenshot in vm-out/
```

Lo script scarica l'immagine cloud, avvia QEMU (HVF, 2 vCPU, 4 GB), installa l'app nella VM e percorre i
7 passi con hardware, dischi, download OpenCore/kext e `ocvalidate` veri; alla fine copia gli screenshot e
`summary.json` in `vm-out/`. `KEEP_VM=1` lascia la macchina accesa per altre prove.

## Struttura

```
electron/
  hardware/     probe Linux/Windows, classificazione CPU, fingerprint
  compat/       catalogo macOS, regole GPU e motore di compatibilità
  modules/      catalogo kext/driver, download GitHub con cache e verifica
  installer/    macrecovery.py + gibMacOS: download locale di macOS
  opencore/     builder EFI, config.plist, macserial, ocvalidate
  report/       istruzioni.txt
  usb/          piano di partizionamento e script USB
  db/           SQLite (sql.js) per macchine e build
  ai/           client Ollama con degrado controllato
  diagnostics/  lettura di panic-*.txt / opencore-*.txt e correzioni
  report/       istruzioni.txt (include la sezione panic e log)
  session.ts    orchestrazione della pipeline
docs/           matrici di test hardware
src/            interfaccia React (wizard a 6 passi + archivio)
scripts/        self-test headless, audit della matrice, test in VM
```

## Dati locali

| Cosa | Dove |
| --- | --- |
| Database macchine/build | `<userData>/hackforge.db` |
| Cache OpenCore/kext e tool installer | `<userData>/cache/` |
| Installer macOS scaricato | `Documenti/HackForge/installer/` |
| EFI, script, `istruzioni.txt` | `Documenti/HackForge/<versione>-<fingerprint>/` |

Nessun dato viene inviato in rete, tranne i download da GitHub e le richieste a Ollama in locale.

## Licenza

MIT. HackForge non è affiliato ad Apple. macOS va usato solo su hardware posseduto legalmente.

---

**Progetto di [Davide Andaloro](https://andalorodavide.pages.dev).** Altri progetti e lavori nel [portfolio](https://andalorodavide.pages.dev).
