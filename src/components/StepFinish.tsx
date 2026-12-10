import type { BuildResult, InstallerResult } from '../../shared/types'
import { Badge, Card, Spinner } from './ui'

interface Props {
  result: BuildResult
  installer: InstallerResult | null
  instructions: string
  loading: boolean
  copied: boolean
  onCopy: () => void
  onOpenFolder: () => void
  onOpenInstructions: () => void
}

export function StepFinish({
  result,
  installer,
  instructions,
  loading,
  copied,
  onCopy,
  onOpenFolder,
  onOpenInstructions
}: Props): JSX.Element {
  return (
    <div>
      <div className="kicker">Passo 07 — istruzioni</div>
      <h1 className="h1">Tutto pronto per la chiavetta.</h1>
      <p className="lede">
        Nella cartella di lavoro trovi la EFI, lo script per preparare la USB e <b>istruzioni.txt</b>: contiene
        le impostazioni del BIOS, l’avvio e i comandi da incollare nel Terminale di macOS per spostare la EFI sul
        disco.
      </p>

      <div className="section grid cols-2">
        <Card kicker="Cartella di lavoro" title={result.macosName}>
          <div className="stack small">
            <div className="mono tiny" style={{ overflowWrap: 'anywhere' }}>
              {result.efiPath}
            </div>
            <div className="row">
              {result.instructionsPath && <Badge tone="ok">istruzioni.txt</Badge>}
              <Badge tone="info">{result.kexts.length} kext</Badge>
              <Badge tone="neutral">OpenCore {result.openCoreVersion ?? '?'}</Badge>
            </div>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <button className="btn" onClick={onOpenFolder}>
              Apri cartella
            </button>
            <button className="btn btn-ghost" onClick={onOpenInstructions}>
              Apri istruzioni.txt
            </button>
            <button className="btn btn-primary" onClick={onCopy}>
              {copied ? 'Copiato' : 'Copia istruzioni'}
            </button>
          </div>
        </Card>

        <Card kicker="Memoria locale" title="Questa macchina è nello storico">
          <p className="small muted">
            Hardware, versione scelta, kext e controlli sono salvati in un database SQLite locale. Su una macchina
            identica HackForge riconosce il fingerprint e propone la configurazione già pronta, senza rifare tutti
            i passaggi.
          </p>
          <div className="row" style={{ marginTop: 10 }}>
            <Badge tone="acid">salvata</Badge>
            {result.buildId && <span className="mono tiny dim">{result.buildId.slice(0, 8)}</span>}
          </div>
        </Card>
      </div>

      {installer?.ok && (
        <div className="section">
          <Card
            kicker="Installer macOS"
            title={
              installer.engine === 'macrecovery'
                ? 'Recovery Apple pronto'
                : installer.engine === 'local'
                  ? 'Installer locale già disponibile'
                  : 'Installer completo pronto'
            }
            actions={
              <Badge tone="ok">
                {installer.engine === 'macrecovery' ? 'macrecovery' : installer.engine === 'local' ? 'file locale' : 'gibMacOS'}
              </Badge>
            }
          >
            <div className="mono tiny" style={{ overflowWrap: 'anywhere' }}>
              {installer.localPath ?? installer.recoveryDir ?? installer.outputDir}
            </div>
            <p className="small muted" style={{ marginTop: 8 }}>
              {installer.engine === 'macrecovery'
                ? 'Lo script USB copia com.apple.recovery.boot nella radice della chiavetta, accanto alla EFI: si avvia da OpenCore come “macOS Base System”.'
                : installer.engine === 'local'
                  ? 'Il file resta dov’è: HackForge non lo copia. istruzioni.txt spiega come trasformarlo in chiavetta con createinstallmedia (da macOS) oppure con balenaEtcher/dd per un .iso.'
                  : 'I pacchetti Apple sono pronti: per creare la chiavetta serve createinstallmedia da macOS, oppure usa il recovery di macrecovery.'}
            </p>
          </Card>
        </div>
      )}

      <div className="section">
        <Card
          kicker="istruzioni.txt"
          title="Anteprima"
          actions={<span className="tiny dim">{instructions.split('\n').length} righe</span>}
        >
          {loading ? (
            <Spinner label="lettura file" />
          ) : (
            <pre className="instructions">{instructions || 'File non disponibile.'}</pre>
          )}
        </Card>
      </div>

      <div className="section note">
        <b>Nota sull’installer.</b> Il download di macOS usa i tool open source{' '}
        <span className="mono">macrecovery.py</span> (OpenCorePkg) e <span className="mono">gibMacOS</span>, eseguiti
        in locale. Il passo è opzionale: se hai già una chiavetta installante, basta la EFI. Se il download non è
        stato fatto, <span className="mono">istruzioni.txt</span> spiega come crearla.
      </div>
    </div>
  )
}
