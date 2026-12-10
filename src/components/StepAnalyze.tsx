import type { AnalysisResult, EnvInfo } from '../../shared/types'
import { Badge, Card, Empty, Spec, Spinner } from './ui'

interface Props {
  env: EnvInfo | null
  analysis: AnalysisResult | null
  busy: boolean
  onAnalyze: () => void
}

export function StepAnalyze({ env, analysis, busy, onAnalyze }: Props): JSX.Element {
  const profile = analysis?.profile
  const unsupportedHost = env && env.hostOs !== 'linux' && env.hostOs !== 'windows'

  return (
    <div>
      <div className="kicker">Passo 01 — rilevamento</div>
      <h1 className="h1">La EFI giusta parte da quello che c’è dentro.</h1>
      <p className="lede">
        HackForge legge CPU, scheda madre, firmware, GPU, rete e dischi da Linux o Windows. Da questi dati
        derivano la versione di macOS, i kext e i driver OpenCore corretti per questa macchina.
      </p>

      {unsupportedHost && (
        <div className="note" style={{ marginTop: 18 }}>
          Stai usando HackForge su <b>{env?.hostOs === 'macos' ? 'macOS' : env?.platform}</b>. L’analisi hardware è
          pensata per Linux e Windows: avvia l’app su uno dei due sistemi per creare la EFI.
        </div>
      )}

      <div className="row" style={{ marginTop: 20 }}>
        <button className="btn btn-primary" onClick={onAnalyze} disabled={busy}>
          {busy ? 'Analisi in corso…' : analysis ? 'Rianalizza la macchina' : 'Analizza questa macchina'}
        </button>
        {busy && <Spinner label="lettura hardware" />}
        {analysis?.cached && (
          <Badge tone="info">
            già vista · {analysis.machine?.buildCount ?? 0} configurazioni salvate
          </Badge>
        )}
      </div>

      {!profile && !busy && (
        <div className="section">
          <Empty title="Nessuna analisi ancora">
            Premi il pulsante: non viene scritto nulla sui dischi, è solo lettura.
          </Empty>
        </div>
      )}

      {profile && (
        <div className="fade">
          <div className="section grid cols-2">
            <Card kicker="Processore" title={profile.cpu.model}>
              <div className="grid cols-2">
                <Spec label="Vendor" value={profile.cpu.vendor || '—'} />
                <Spec label="Generazione" value={profile.cpu.generation ? `${profile.cpu.generation}ª` : '—'} />
                <Spec label="Core / thread" value={`${profile.cpu.cores} / ${profile.cpu.threads}`} />
                <Spec label="Architettura" value={profile.cpu.arch} />
              </div>
            </Card>
            <Card kicker="Scheda madre" title={profile.board.productName || profile.board.model || 'Sconosciuta'}>
              <div className="grid cols-2">
                <Spec label="Vendor" value={profile.board.vendor || '—'} />
                <Spec label="Modello" value={profile.board.model || '—'} />
                <Spec label="BIOS" value={`${profile.board.biosVendor} ${profile.board.biosVersion}`.trim() || '—'} />
                <Spec label="Data BIOS" value={profile.board.biosDate || '—'} />
              </div>
            </Card>
          </div>

          <div className="section grid cols-3">
            <Card kicker="Firmware">
              <Spec
                label="Modalità"
                value={profile.firmware.mode === 'uefi' ? 'UEFI' : profile.firmware.mode === 'legacy' ? 'BIOS legacy' : 'Sconosciuta'}
              />
              <div style={{ height: 8 }} />
              <Spec
                label="Secure Boot"
                value={profile.firmware.secureBoot === null ? 'non rilevato' : profile.firmware.secureBoot ? 'attivo' : 'disattivato'}
              />
            </Card>
            <Card kicker="Memoria">
              <Spec label="RAM" value={`${profile.memoryGb || '?'} GB`} hint="Consigliati almeno 8 GB" />
              <div style={{ height: 8 }} />
              <Spec label="Form factor" value={profile.laptop ? 'Portatile' : 'Desktop'} />
            </Card>
            <Card kicker="Identità">
              <Spec label="Fingerprint" value={<span className="mono tiny">{profile.fingerprint.slice(0, 16)}…</span>} />
              <div style={{ height: 8 }} />
              <Spec label="Sistema host" value={profile.os} />
            </Card>
          </div>

          <div className="section grid cols-2">
            <Card kicker={`GPU · ${profile.gpus.length}`} title="Grafica">
              <div className="stack">
                {profile.gpus.length === 0 && <div className="muted small">Nessuna GPU rilevata.</div>}
                {profile.gpus.map((gpu, index) => (
                  <div key={`${gpu.model}-${index}`} className="spread">
                    <div>
                      <div>{gpu.model}</div>
                      <div className="tiny dim">
                        {gpu.vendor} · {gpu.integrated ? 'integrata' : 'dedicata'} {gpu.pnpId ? `· ${gpu.pnpId}` : ''}
                      </div>
                    </div>
                    <Badge tone={gpu.integrated ? 'neutral' : 'info'}>{gpu.integrated ? 'iGPU' : 'dGPU'}</Badge>
                  </div>
                ))}
              </div>
            </Card>
            <Card kicker={`Rete · ${profile.network.length}`} title="Ethernet, Wi-Fi, Bluetooth">
              <div className="stack">
                {profile.network.length === 0 && <div className="muted small">Nessuna scheda di rete rilevata.</div>}
                {profile.network.map((net, index) => (
                  <div key={`${net.model}-${index}`} className="spread">
                    <div>
                      <div>{net.model || 'Sconosciuta'}</div>
                      <div className="tiny dim">
                        {net.vendor} {net.model ? `· ${net.model}` : ''}
                      </div>
                    </div>
                    <Badge tone={net.kind === 'wifi' ? 'warn' : net.kind === 'ethernet' ? 'ok' : 'neutral'}>
                      {net.kind}
                    </Badge>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="section grid cols-2">
            <Card kicker={`Dischi · ${profile.storage.length}`} title="Archiviazione">
              <div className="stack">
                {profile.storage.map((disk, index) => (
                  <div key={`${disk.device}-${index}`} className="spread">
                    <div>
                      <div>{disk.model}</div>
                      <div className="tiny dim">
                        {disk.device} · {disk.bus} {disk.removable ? '· rimovibile' : ''}
                      </div>
                    </div>
                    <span className="mono small">{disk.sizeGb} GB</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card kicker={`Audio · ${profile.audio.length}`} title="Codec audio">
              <div className="stack">
                {profile.audio.length === 0 && <div className="muted small">Nessun codec rilevato.</div>}
                {profile.audio.map((audio, index) => (
                  <div key={`${audio.model}-${index}`}>{audio.model}</div>
                ))}
              </div>
            </Card>
          </div>

          {profile.warnings.length > 0 && (
            <div className="note" style={{ marginTop: 16 }}>
              <b>Note del rilevamento:</b>
              <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                {profile.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
