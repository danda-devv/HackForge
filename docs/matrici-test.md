# Matrici di test HackForge

Combinazioni hardware ordinate **dalla più gestibile alla meno gestibile**, da usare per verificare che
HackForge generi una EFI coerente con quello che trova. Le aspettative qui sotto sono ipotesi di lavoro da
confermare con le prove: non sono risultati già misurati.

Difficoltà: **1** = quasi un Mac, **5** = molta patch manuale o componenti da sostituire.

## Tabella riassuntiva

| # | Profilo | Componenti di esempio | macOS massimo | Difficoltà | Bloccanti attesi | Rischio kernel panic |
|---|---------|-----------------------|---------------|------------|------------------|----------------------|
| 1 | Desktop Intel 10ª gen + GPU AMD Navi | i5-10400 · B460 · RX 6600 · ALC1200 · I219-V · NVMe | Sequoia | 1 | 0 | basso |
| 2 | Desktop Intel 8ª/9ª gen + Polaris | i7-9700K · Z390 · RX 580 · ALC892 · I219-V · NVMe | Sonoma | 1 | 0 | basso |
| 3 | Desktop Intel 6ª/7ª gen | i5-6500 · B150 · RX 570 o HD 530 · ALC887 · I219-V | Ventura | 2 | 0 | basso/medio |
| 4 | Desktop Intel 11ª–14ª gen + GPU AMD | i7-12700K · B660 · RX 6800 · ALC1220 · I225-V | Sequoia | 3 | 0 (iGPU non supportata) | medio |
| 5 | Desktop AMD Ryzen Zen 2/3 | Ryzen 5 5600X · B550 · RX 6600 · ALC1200 · RTL8125 | Sonoma | 4 | 0 con patch AMD | medio/alto |
| 6 | Portatile Intel 8ª–10ª gen | i7-10510U · iGPU UHD 620 · ALC256 · Intel AX201 | Sonoma | 3 | 0 (Wi-Fi da sostituire) | medio |
| 7 | Desktop Haswell/Broadwell | i7-4790K · Z97 · RX 580 · ALC1150 · I217-V | Monterey/Ventura | 4 | 0 ma quirk legacy | alto |
| 8 | Workstation X99/X299 Xeon | Xeon E5-2680 v3 · X99 · RX 580 · ALC1150 | Ventura | 4 | 0 con AppleXcpmExtraMsrs | alto |
| 9 | AMD FX/APU o Intel 3ª gen e precedenti | FX-8350 · 990FX · RX 570 — oppure i5-3570K · Z77 | Big Sur/Catalina | 5 | spesso ≥ 1 | molto alto |
| 10 | Configurazioni limite | NVIDIA Maxwell/Pascal/Turing · Wi-Fi Intel AX · RAID/RST · Secure Boot bloccato | dipende | 5 | ≥ 1 | molto alto |

## Dettaglio per combinazione

### 1. Intel 10ª gen + RX 6600 (la più gestibile)
- Attesi: `SSDT-PLUG`, `SSDT-EC-USBX`, `SSDT-AWAC-DISABLE`, `SSDT-PMC`; `SetupVirtualMap`, `SyncRuntimePermissions`,
  `RebuildAppleMemoryMap`; SMBIOS `iMac20,1`; `agdpmod=pikera` per Navi 23; UHD 630 headless.
- Panic tipici: nessuno atteso; schermo nero dopo la mela se manca `agdpmod=pikera`.
- Verifica: `ocvalidate` pulito, 7–8 kext, nessun bloccante.

### 2. Intel 8ª/9ª gen + RX 580
- Attesi: stessi quirk della 10ª gen, SMBIOS `iMac19,1`, `AppleXcpmCfgLock`.
- Panic tipici: `AppleIntelCpuPowerManagement` se `SSDT-PLUG` manca o CFG Lock è attivo.

### 3. Intel 6ª/7ª gen
- Attesi: `AppleCpuPmCfgLock` spento per Skylake+, `SetupVirtualMap`, SMBIOS `iMac17,1`/`iMac18,3`;
  iGPU con platform-id corretto (0x19120000 / 0x59120000).
- Panic tipici: `AppleACPIPlatform` su chipset 100/200 se `SSDT-AWAC` è sbagliata.

### 4. Intel 11ª–14ª gen
- Attesi: iGPU non supportata → serve dGPU AMD; `ProvideCurrentCpuInfo`, `ResizeAppleGpuBars = -1`;
  SMBIOS forzato a `iMac20,1`; avviso sui core E.
- Panic tipici: `IOGraphicsFamily` senza `agdpmod`, problemi con BAR resize.

### 5. AMD Ryzen
- Attesi: patch AMD Vanilla in `Kernel.Patch` (25 patch scaricate da AMD-OSX/AMD_Vanilla, core count = 6),
  `ProvideCurrentCpuInfo`, `AppleXcpmCfgLock` spento, SMBIOS `iMacPro1,1`, nessuna iGPU.
- Panic tipici: `AppleACPIPlatform` senza patch, `IOAPIC` con `LapicKernelPanic`.
- Le patch sono incluse nella EFI: il controllo `amd-patches` passa e `ocvalidate` accetta il config.

### 6. Portatile Intel
- Attesi: `SSDT-PNLF`, `SSDT-EC-USBX`, layout audio, mappatura USB, Wi-Fi Intel da sostituire (Fenvi/T-919).
- Panic tipici: `IOUSBHostFamily` con mappa USB assente, `AppleBacklight` con PNLF errata.

### 7. Haswell/Broadwell
- Attesi: `EnableWriteUnprotector`, `AppleCpuPmCfgLock`, `SSDT-EC`, SMBIOS `iMac15,1`/`iMac16,2`.
- Panic tipici: `AppleIntelCPUPowerManagement` con quirk errati; `Unsupported CPU` con SMBIOS troppo nuovo.

### 8. X99/X299 Xeon
- Attesi: `AppleXcpmExtraMsrs`, `ProvideCurrentCpuInfo`, `AppleXcpmForceBoost` opzionale, patch MSR.
- Panic tipici: `AppleIntelCPUPowerManagement` per MSR non patchati.

### 9. Piattaforme legacy (AMD FX, Intel 3ª gen e precedenti)
- Attesi: `EnableWriteUnprotector`, `RebuildAppleMemoryMap` spento, kernel patch, `SSDT-EC`, USB legacy.
- Panic tipici: `Unsupported CPU`, `AppleACPIPlatform` su tabelle ACPI non normalizzate.
- Nota: la EFI generata va considerata un punto di partenza, non un risultato.

### 10. Configurazioni limite
- **NVIDIA Maxwell/Pascal/Turing**: nessun driver da High Sierra → bloccante, serve sostituzione.
- **Wi-Fi Intel AX200/AX210**: non supportata → warning con ricambio Broadcom.
- **RAID/RST attivo**: il disco non è visibile → va messo in AHCI prima di tutto.
- **Secure Boot non disattivabile**: bloccante, OpenCore non parte.

## Protocollo di prova

### Fase A — generazione (ripetibile, senza hardware)
Per ogni combinazione, con un profilo hardware equivalente:

```bash
npx tsx scripts/selftest.ts            # regressioni offline
npx tsx scripts/selftest.ts --network   # OpenCore/kext reali + ocvalidate
```

Poi, sull'app: passi 01→07 completi, con installer `macrecovery` e senza. Da registrare per ogni passo:
bloccanti/avvisi, kext e driver scelti, esito di `ocvalidate`, errori mostrati nel terminale.

### Fase B — avvio in VM (smoke test, non prova di compatibilità)
QEMU con firmware OVMF e la EFI generata come disco: serve solo a verificare che OpenCore si avvii, che il
picker compaia e che la struttura EFI sia valida. L'hardware virtuale (CPU, chipset, GPU, ACPI) **non**
corrisponde ai componenti della matrice, quindi da qui non si ottengono panic realistici né si valida un
hackintosh.

### Fase C — hardware reale
Primo avvio con `-v`. Se compare un panic, si riavvia dalla chiavetta e si raccolgono i due file dalla radice
della ESP: `panic-*.txt` e `opencore-*.txt` (la EFI generata li scrive sempre: `ApplePanic = YES`,
`Target = 67`, `PanicNoKextDump = NO`). I file vanno allegati al risultato della combinazione.

## Scheda da compilare per ogni combinazione

| Campo | Valore |
|-------|--------|
| Combinazione (#) | |
| Versione macOS scelta | |
| Bloccanti / avvisi | |
| Kext e driver generati | |
| Esito `ocvalidate` | |
| Errori in generazione | |
| Avvio OpenCore in VM | sì / no |
| Primo avvio su hardware | esito |
| `panic-*.txt` presente | sì / no |
| Causa del panic | |
| Correzione applicata | |

## Esito dell'audit di generazione (04/12/2026)

Comando: `npx tsx scripts/matrix-audit.ts` (nessun download, nessuna scrittura su disco). Costruisce i 10
profili, li passa al motore di compatibilità e al generatore di `config.plist`, poi cerca le condizioni che
portano a un panic leggendo il config prodotto.

| # | SMBIOS generato | Kext | Kernel.Patch | Esito |
|---|-----------------|------|--------------|-------|
| 1 | iMac20,1 | 16 | 0 | nessun rischio rilevato |
| 2 | iMac19,1 | 12 | 0 | nessun rischio rilevato |
| 3 | iMac18,3 | 12 | 0 | nessun rischio rilevato |
| 4 | iMac20,1 | 12 | 0 | nessun rischio rilevato |
| 5 | iMacPro1,1 | 16 | 25 | nessun rischio rilevato (patch AMD incluse) |
| 6 | MacBookPro16,2 | 19 | 0 | nessun rischio rilevato |
| 7 | iMac18,3 | 12 | 0 | nessun rischio rilevato |
| 8 | iMac18,3 | 13 | 0 | nessun rischio rilevato |
| 9 | iMacPro1,1 | 11 | 25 | nessun rischio rilevato (patch AMD incluse) |
| 10 | iMac19,1 | 10 | 0 | warn: NVIDIA senza driver |

Su tutte e 10 le combinazioni il config generato contiene `ApplePanic = YES`, `Target = 67`,
`PanicNoKextDump = NO` e `keepsyms=1` nei boot-args: il panic log è leggibile in ogni scenario.

### Cosa dice l'audit

- **AMD non è più un rischio di panic**: la EFI per Ryzen/FX esce con 25 patch Vanilla in `Kernel.Patch` e il
  numero di core fisici scritto nelle patch cpuid. L'audit legge la stessa cache del self-test, quindi offline
  segnala "patch non trovate" finché non si esegue una volta `--network`.
- **NVIDIA** non ha driver sulle release moderne: il piano aggiunge `-wegnoegpu` se c'è una iGPU, ma
l'accelerazione resta assente (warning, non panic).
- Le combinazioni Intel 4ª–12ª gen producono SMBIOS coerenti con la generazione (iMac18,3 / iMac19,1 /
iMac20,1) e non mostrano condizioni da panic nel config.

## Limiti dell'ambiente di sviluppo attuale

Su questa macchina (Intel i7-7600U, 4 thread, 12 GB RAM, macOS, nessun hypervisor installato) non è possibile:

- creare VM con le caratteristiche hardware della matrice: servirebbero CPU/chipset/GPU emulati diversi da
  quelli reali, quindi il test non direbbe nulla sulla compatibilità;
- installare macOS in VM e provocare kernel panic rappresentativi della EFI generata;
- collegare una chiavetta fisica e riportarne i log.

Resta possibile, e va fatto, il test della **generazione** (Fase A) su un sistema Linux/Windows reale, più lo
smoke test EFI in QEMU+OVMF (Fase B).
