import type { BuildResult, PanicScanResult } from '../../shared/types'
import { Badge, Card, Empty, Spinner } from './ui'

interface Props {
  scan: PanicScanResult | null
  busy: boolean
  rebuildBusy: boolean
  rebuild: BuildResult | null
  canRebuild: boolean
  onScan: () => void
  onRebuild: () => void
  onOpenEfi: () => void
}

function severityTone(severity: 'blocker' | 'warning' | 'info'): 'bad' | 'warn' | 'info' {
  return severity === 'blocker' ? 'bad' : severity === 'warning' ? 'warn' : 'info'
}

export function Diagnostics({
  scan,
  busy,
  rebuildBusy,
  rebuild,
  canRebuild,
  onScan,
  onRebuild,
  onOpenEfi
}: Props): JSX.Element {
  const panic = scan?.panic ?? null
  const fixes = panic?.findings.flatMap((finding) => finding.fixes) ?? []

  return (
    <div>
      <div className="kicker">Diagnostica — avvio fallito</div>
      <h1 className="h1">La chiavetta racconta cosa è andato storto.</h1>
      <p className="lede">
        Ogni EFI preparata da HackForge salva i log sulla partizione EFI: <span className="mono">panic-*.txt</span> con
        lo stack trace del kernel e <span className="mono">opencore-*.txt</span> con quirk, kext e driver. Inserisci la
        chiavetta e la scansione trova il panic più recente, ne indica la causa e propone la correzione.
      </p>

      <div className="row" style={{ marginTop: 18 }}>
        <button className="btn btn-primary" onClick={onScan} disabled={busy}>
          {busy ? 'Scansione in corso…' : 'Cerca log sulla chiavetta'}
        </button>
        {busy && <Spinner label="leggo le partizioni" />}
        {scan && <Badge tone="neutral">{scan.logs.length} file trovati</Badge>}
      </div>

      {scan?.error && (
        <div className="note" style={{ marginTop: 16 }}>
          {scan.error}
        </div>
      )}

      {!scan && !busy && (
        <div className="section">
          <Empty title="Nessuna scansione ancora">
            La ricerca guarda la radice delle partizioni EFI/FAT32 montate e delle chiavette collegate.
          </Empty>
        </div>
      )}

      {scan && (
        <div className="fade">
          <div className="section">
            <Card kicker="Partizioni controllate" title={`${scan.scannedRoots.length} percorsi`}>
              <div className="stack">
                {scan.scannedRoots.length === 0 && <div className="small muted">Nessuna partizione EFI visibile.</div>}
                {scan.scannedRoots.map((root) => (
                  <div className="mono tiny" key={root} style={{ overflowWrap: 'anywhere' }}>
                    {root}
                  </div>
                ))}
              </div>
              {scan.logs.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  {scan.logs.map((log) => (
                    <div className="module-row" key={log.path}>
                      <div>
                        <div className="mono tiny">{log.fileName}</div>
                        <div className="tiny dim">{new Date(log.modified).toLocaleString('it-IT')}</div>
                      </div>
                      <Badge tone={log.kind === 'panic' ? 'bad' : 'neutral'}>{log.kind}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {panic && (
            <>
              <div className="section grid cols-3">
                <Card kicker="Panic più recente">
                  <div className="spread">
                    <span className="h2" style={{ margin: 0 }}>
                      {panic.findings[0]?.title ?? 'Panic'}
                    </span>
                    <Badge tone={panic.confidence === 'alta' ? 'ok' : panic.confidence === 'media' ? 'warn' : 'neutral'}>
                      lettura {panic.confidence}
                    </Badge>
                  </div>
                  <div className="tiny dim" style={{ marginTop: 8 }}>
                    {panic.takenAt ? new Date(panic.takenAt).toLocaleString('it-IT') : 'data non disponibile'}
                  </div>
                </Card>
                <Card kicker="Kernel">
                  <div className="small mono" style={{ overflowWrap: 'anywhere' }}>
                    {panic.kernelVersion ?? 'versione non leggibile'}
                  </div>
                  <div className="tiny dim" style={{ marginTop: 8 }}>
                    {panic.backtrace.length} kext nello stack trace
                  </div>
                </Card>
                <Card kicker="Correzioni">
                  <div className="h2" style={{ margin: 0 }}>
                    {fixes.length}
                  </div>
                  <div className="small muted" style={{ marginTop: 6 }}>
                    Modifiche pronte per una nuova EFI.
                  </div>
                </Card>
              </div>

              <div className="section">
                <Card kicker="Riga di panic" title={panic.fileName}>
                  <pre className="terminal" style={{ margin: 0 }}>
                    {panic.panicLine ?? 'panic(...) non trovata nel file'}
                  </pre>
                  {panic.backtrace.length > 0 && (
                    <div className="chips" style={{ marginTop: 12 }}>
                      {panic.backtrace.map((kext) => (
                        <span className="chip" key={kext}>
                          {kext}
                        </span>
                      ))}
                    </div>
                  )}
                </Card>
              </div>

              <div className="section">
                <Card kicker="Causa probabile" title="Cosa dicono i log">
                  {panic.findings.map((finding) => (
                    <div className={`issue sev-${finding.severity}`} key={finding.id}>
                      <div className="issue-top">
                        <span className={`sev-mark sev-${finding.severity}`} aria-hidden="true" />
                        <span className="issue-title">{finding.title}</span>
                        <Badge tone={severityTone(finding.severity)}>{finding.severity}</Badge>
                      </div>
                      <div className="issue-detail">{finding.detail}</div>
                      {finding.suspect && (
                        <div className="tiny dim" style={{ marginTop: 4 }}>
                          Primo componente nello stack: <span className="mono">{finding.suspect}</span>
                        </div>
                      )}
                      {finding.fixes.length > 0 && (
                        <div className="issue-extra">
                          {finding.fixes.map((action) => (
                            <div key={action.id} className="small">
                              · {action.label}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </Card>
              </div>

              <div className="section">
                <Card
                  kicker="Rigenerazione"
                  title="Correggi e riverifica tutto"
                  actions={
                    <button className="btn btn-primary" onClick={onRebuild} disabled={rebuildBusy || !canRebuild || fixes.length === 0}>
                      {rebuildBusy ? 'Rigenero la EFI…' : 'Rigenera la EFI con le correzioni'}
                    </button>
                  }
                >
                  {!canRebuild && (
                    <div className="small muted">
                      Serve una macchina analizzata: completa il passo 01 e scegli la versione macOS, poi torna qui.
                    </div>
                  )}
                  {canRebuild && fixes.length === 0 && (
                    <div className="small muted">
                      Il panic non ha una correzione automatica: usa le indicazioni sopra e rigenera manualmente.
                    </div>
                  )}
                  {fixes.length > 0 && (
                    <div className="stack small">
                      {scan.overrides?.reasons?.map((reason) => (
                        <div key={reason}>· {reason}</div>
                      ))}
                    </div>
                  )}
                  {rebuildBusy && <Spinner label="config, ocvalidate e istruzioni" />}
                  {rebuild && (
                    <div style={{ marginTop: 14 }}>
                      <div className="row">
                        <Badge tone={rebuild.ok ? 'ok' : 'bad'}>{rebuild.ok ? 'EFI riverificata' : 'controlli falliti'}</Badge>
                        <span className="mono tiny dim">{rebuild.efiPath}</span>
                      </div>
                      <div style={{ marginTop: 10 }}>
                        {rebuild.checks.map((check) => (
                          <div className="check" key={check.id}>
                            <div>
                              <span className={`pill pill-${check.status === 'pass' ? 'pass' : check.status === 'warn' ? 'warn' : 'fail'}`}>
                                {check.status}
                              </span>
                            </div>
                            <div>
                              <div className="check-label">{check.label}</div>
                              <div className="check-detail">{check.detail}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="row" style={{ marginTop: 14 }}>
                        <button className="btn" onClick={onOpenEfi} disabled={!rebuild.efiPath}>
                          Apri la EFI
                        </button>
                      </div>
                    </div>
                  )}
                </Card>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
