import { useEffect, useRef } from 'react'
import type { InstallerEngine, InstallerEnv, InstallerProgress, InstallerResult } from '../../shared/types'
import { Badge, Bar, Card, Spinner } from './ui'

interface Props {
  env: InstallerEnv | null
  versionName: string
  versionId: string
  engine: InstallerEngine
  result: InstallerResult | null
  progress: InstallerProgress[]
  busy: boolean
  onEngine: (engine: InstallerEngine) => void
  onStart: () => void
  onPick: () => void
  onCancel: () => void
  onOpenFolder: () => void
}

const ENGINES: {
  id: InstallerEngine
  title: string
  badge: string
  body: string
  detail: string
}[] = [
  {
    id: 'macrecovery',
    title: 'Recovery Apple · macrecovery.py',
    badge: 'consigliato per la USB',
    body: 'Scarica BaseSystem/RecoveryImage di Apple (~1 GB) in com.apple.recovery.boot: si avvia da OpenCore senza bisogno di un Mac.',
    detail: 'Il tool ufficiale incluso in OpenCorePkg. Prende il recovery più recente disponibile per la BoardID.'
  },
  {
    id: 'gibmacos',
    title: 'Installer completo · gibMacOS',
    badge: 'versione scelta',
    body: `Scarica i pacchetti Apple di ${'{versione}'} (InstallAssistant.pkg per macOS 11+): può occupare molti GB.`,
    detail: 'Per creare la chiavetta serve createinstallmedia da macOS; su Windows/Linux conviene il recovery.'
  },
  {
    id: 'local',
    title: 'Installer già sul PC · pkg / iso / dmg',
    badge: 'nessun download',
    body: 'Usa un installer macOS che hai già scaricato: HackForge non riscarica nulla e lo cita nelle istruzioni.',
    detail: 'Un .app o .pkg richiede createinstallmedia da macOS; un .iso/.dmg completo si scrive con balenaEtcher o dd.'
  }
]

export function StepInstaller({
  env,
  versionName,
  versionId,
  engine,
  result,
  progress,
  busy,
  onEngine,
  onStart,
  onPick,
  onCancel,
  onOpenFolder
}: Props): JSX.Element {
  const terminalRef = useRef<HTMLDivElement>(null)
  const last = progress[progress.length - 1]
  const percent = last?.percent ?? 0
  const pythonReady = Boolean(env?.python.available)
  const selected = ENGINES.find((item) => item.id === engine) ?? ENGINES[0]!

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.scrollTop = terminalRef.current.scrollHeight
  }, [progress.length])

  return (
    <div>
      <div className="kicker">Passo 05 — installer macOS</div>
      <h1 className="h1">Scarico macOS da Apple, in locale.</h1>
      <p className="lede">
        HackForge esegue i tool open source <span className="mono">macrecovery.py</span> (OpenCorePkg) e{' '}
        <span className="mono">gibMacOS</span> sulla tua macchina: nessun cloud, nessun installer di terze parti.
        Il download è opzionale — se hai già una chiavetta installante puoi saltarlo.
      </p>

      <div className="section grid cols-2">
        {ENGINES.map((item) => (
          <button
            key={item.id}
            className="version"
            data-selected={engine === item.id}
            onClick={() => onEngine(item.id)}
            disabled={busy}
          >
            <div className="spread">
              <span className="version-name">{item.title}</span>
              <Badge tone={item.id === 'macrecovery' ? 'acid' : 'neutral'}>{item.badge}</Badge>
            </div>
            <div className="small muted">{item.body.replace('{versione}', versionName || 'macOS')}</div>
            <div className="version-notes">
              <span>· {item.detail}</span>
            </div>
          </button>
        ))}
      </div>

      {engine === 'macrecovery' && (
        <div className="note" style={{ marginTop: 14 }}>
          <b>Nota sulla versione.</b> Il recovery di Apple è quello più recente disponibile, non necessariamente{' '}
          {versionName || 'la versione scelta'}. Per installare esattamente {versionName || 'la versione scelta'}{' '}
          usa <b>gibMacOS</b>. Il recovery è comunque il supporto più semplice da creare da Linux/Windows.
        </div>
      )}

      <div className="section">
        <Card
          kicker="Ambiente"
          title={
            engine === 'local'
              ? 'Installer locale: nessun tool da scaricare'
              : pythonReady
                ? `Python ${env?.python.version}`
                : 'Python 3 non trovato'
          }
          actions={
            <Badge tone={engine === 'local' || pythonReady ? 'ok' : 'warn'}>
              {engine === 'local' ? 'non serve Python' : pythonReady ? env?.python.command : 'serve Python 3'}
            </Badge>
          }
        >
          <p className="small muted">{env?.python.hint ?? 'Controllo Python in corso…'}</p>
          {env?.downloadRoot && (
            <div className="tiny dim" style={{ marginTop: 8, overflowWrap: 'anywhere' }}>
              Cartella download: <span className="mono">{env.downloadRoot}</span>
            </div>
          )}
          {!pythonReady && engine !== 'local' && (
            <div className="note" style={{ marginTop: 12 }}>
              Installa Python 3 da <span className="mono">python.org</span> (su Windows spunta “Add to PATH”), riavvia
              HackForge e torna qui. La EFI OpenCore si prepara anche senza Python.
            </div>
          )}
        </Card>
      </div>

      <div className="section">
        <Card
          kicker="Download"
          title={selected.title}
          actions={
            <>
              {result && <Badge tone={result.ok ? 'ok' : 'bad'}>{result.ok ? 'pronto' : 'errore'}</Badge>}
              {busy && <Spinner label={last?.phase ?? 'avvio'} />}
            </>
          }
        >
          <div className="row">
            {engine === 'local' ? (
              <button className="btn btn-primary" onClick={onPick} disabled={busy}>
                {busy ? 'Apro i file…' : 'Scegli il file…'}
              </button>
            ) : (
              <button className="btn btn-primary" onClick={onStart} disabled={busy || !pythonReady}>
                {busy ? 'Download in corso…' : engine === 'macrecovery' ? 'Scarica il recovery' : 'Scarica l’installer'}
              </button>
            )}
            {busy && (
              <button className="btn btn-danger" onClick={onCancel}>
                Annulla
              </button>
            )}
            {result?.ok && (
              <button className="btn" onClick={onOpenFolder}>
                Apri cartella
              </button>
            )}
          </div>

          {(busy || progress.length > 0) && (
            <div style={{ marginTop: 14 }}>
              <Bar value={percent} tone={last?.level === 'error' ? 'red' : 'acid'} />
              <div className="terminal" style={{ marginTop: 10 }} ref={terminalRef} aria-live="polite">
                {progress.map((event, index) => (
                  <div className="term-line" data-level={event.level} key={`${index}-${event.message}`}>
                    {event.message}
                  </div>
                ))}
                {progress.length === 0 && <div className="term-line" data-level="info">In attesa…</div>}
              </div>
            </div>
          )}

          {result && (
            <div style={{ marginTop: 14 }}>
              {result.ok ? (
                <>
                  <div className="small">
                    {result.engine === 'macrecovery'
                      ? 'Recovery pronto: verrà copiato sulla chiavetta insieme alla EFI.'
                      : result.engine === 'local'
                        ? 'Installer locale pronto: niente download, sarà citato in istruzioni.txt.'
                        : 'Installer completo scaricato: serve macOS per creare la chiavetta con createinstallmedia.'}
                  </div>
                  <div className="tiny dim mono" style={{ marginTop: 6, overflowWrap: 'anywhere' }}>
                    {result.localPath ?? result.recoveryDir ?? result.outputDir}
                  </div>
                  {result.detectedVersion && (
                    <div className="small" style={{ marginTop: 6 }}>
                      Versione riconosciuta: <b>{result.detectedVersion}</b>
                    </div>
                  )}
                  <div style={{ marginTop: 10 }}>
                    {result.artifacts.map((artifact) => (
                      <div className="module-row" key={artifact.path}>
                        <div className="mono tiny" style={{ overflowWrap: 'anywhere' }}>
                          {artifact.name}
                        </div>
                        <div className="small muted">{artifact.sizeMb > 0 ? `${artifact.sizeMb} MB` : 'cartella'}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="alert">{result.error ?? 'Download non riuscito.'}</div>
              )}
            </div>
          )}
        </Card>
      </div>

      <div className="section note">
        <b>Licenza.</b> macOS viene scaricato dai server Apple: usalo solo su hardware che possiedi legalmente.
        {versionId ? '' : ' Scegli prima una versione macOS.'}
      </div>
    </div>
  )
}
