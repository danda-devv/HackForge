import { useEffect, useRef } from 'react'
import type { BuildCheck, BuildProgress, BuildResult, HardwareProfile } from '../../shared/types'
import { Badge, Bar, Card, Spinner } from './ui'

interface Props {
  profile: HardwareProfile
  versionName: string
  installerName?: string | null
  result: BuildResult | null
  progress: BuildProgress[]
  building: boolean
  onBuild: () => void
  onOpenFolder: () => void
  onShowInstructions: () => void
}

function statusPill(status: BuildCheck['status']): JSX.Element {
  return <span className={`pill pill-${status === 'pass' ? 'pass' : status === 'warn' ? 'warn' : 'fail'}`}>{status}</span>
}

export function StepBuild({
  profile,
  versionName,
  installerName,
  result,
  progress,
  building,
  onBuild,
  onOpenFolder,
  onShowInstructions
}: Props): JSX.Element {
  const terminalRef = useRef<HTMLDivElement>(null)
  const last = progress[progress.length - 1]
  const percent = last?.percent ?? 0

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.scrollTop = terminalRef.current.scrollHeight
  }, [progress.length])

  return (
    <div>
      <div className="kicker">Passo 06 — preparazione EFI</div>
      <h1 className="h1">Costruisco OpenCore, kext e config.</h1>
      <p className="lede">
        HackForge scarica OpenCore e i kext precompilati, estrae i binari, genera un config.plist su misura,
        valida la struttura con ocvalidate e verifica le dipendenze fra i kext.
      </p>

      {!result && (
        <div className="section">
          <Card kicker="Riepilogo" title={`${versionName} · ${profile.label}`}>
            <div className="grid cols-3">
              <div>
                <div className="spec-label">Destinazione</div>
                <div className="small">Cartella documenti/HackForge</div>
              </div>
              <div>
                <div className="spec-label">Rete</div>
                <div className="small">Serve connessione per i download</div>
              </div>
              <div>
                <div className="spec-label">Installer</div>
                <div className="small">{installerName ?? 'non scaricato (opzionale)'}</div>
              </div>
            </div>
            <div className="row" style={{ marginTop: 16 }}>
              <button className="btn btn-primary" onClick={onBuild} disabled={building}>
                {building ? 'Preparazione in corso…' : 'Prepara la EFI'}
              </button>
              {building && <Spinner label={last?.message ?? 'avvio'} />}
            </div>
          </Card>
        </div>
      )}

      {(building || progress.length > 0) && (
        <div className="section">
          <Card
            kicker="Avanzamento"
            title={last?.phase ?? 'preparazione'}
            actions={<span className="mono small">{percent}%</span>}
          >
            <Bar value={percent} tone={last?.level === 'error' ? 'red' : 'acid'} />
            <div className="terminal" style={{ marginTop: 12 }} ref={terminalRef} aria-live="polite">
              {progress.map((event, index) => (
                <div className="term-line" data-level={event.level} key={`${index}-${event.message}`}>
                  {event.message}
                </div>
              ))}
              {progress.length === 0 && <div className="term-line" data-level="info">In attesa…</div>}
            </div>
          </Card>
        </div>
      )}

      {result && (
        <div className="section fade">
          <Card
            kicker="Risultato"
            title={result.ok ? 'EFI pronta' : 'EFI preparata con controlli falliti'}
            actions={
              <>
                <Badge tone={result.ok ? 'ok' : 'bad'}>{result.ok ? 'verificata' : 'da controllare'}</Badge>
                {result.reusedFrom && <Badge tone="info">riutilizzata</Badge>}
              </>
            }
          >
            <div className="grid cols-3">
              <div>
                <div className="spec-label">OpenCore</div>
                <div className="small">{result.openCoreVersion ?? '—'}</div>
              </div>
              <div>
                <div className="spec-label">Kext</div>
                <div className="small">{result.kexts.length}</div>
              </div>
              <div>
                <div className="spec-label">Driver</div>
                <div className="small">{result.drivers.length}</div>
              </div>
            </div>

            <div className="divider" />

            {result.checks.map((check) => (
              <div className="check" key={check.id}>
                <div>{statusPill(check.status)}</div>
                <div>
                  <div className="check-label">{check.label}</div>
                  <div className="check-detail">{check.detail}</div>
                </div>
              </div>
            ))}

            <div className="row" style={{ marginTop: 16 }}>
              <button className="btn" onClick={onOpenFolder} disabled={!result.efiPath}>
                Apri cartella EFI
              </button>
              <button className="btn btn-primary" onClick={onShowInstructions}>
                Vai alle istruzioni
              </button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
