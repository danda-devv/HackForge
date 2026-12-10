import type { BuildRecord, MachineRecord } from '../../shared/types'
import { Badge, Card, Empty, Spinner } from './ui'

interface Props {
  machines: MachineRecord[]
  selectedId: string | null
  detail: { machine: MachineRecord; builds: BuildRecord[] } | null
  busy: boolean
  onSelect: (id: string) => void
  onReuse: (buildId: string) => void
  onOpen: (path: string) => void
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('it-IT')
}

export function Archive({ machines, selectedId, detail, busy, onSelect, onReuse, onOpen }: Props): JSX.Element {
  return (
    <div>
      <div className="kicker">Archivio — database locale</div>
      <h1 className="h1">Macchine già configurate.</h1>
      <p className="lede">
        Ogni analisi viene associata a un fingerprint hardware. Riaprire una macchina identica significa partire
        dalla EFI già validata, con la possibilità di copiarla subito su una nuova chiavetta.
      </p>

      {machines.length === 0 && (
        <div className="section">
          <Empty title="Archivio vuoto">
            Completa la prima preparazione: la macchina comparirà qui con la sua cronologia.
          </Empty>
        </div>
      )}

      <div className="section grid cols-2" style={{ alignItems: 'start' }}>
        <div>
          {machines.map((machine) => (
            <button
              key={machine.id}
              className="machine"
              data-selected={machine.id === selectedId}
              onClick={() => onSelect(machine.id)}
            >
              <div>
                <div className="machine-label">{machine.label}</div>
                <div className="machine-meta">
                  {machine.os} · aggiornata {formatDate(machine.lastSeen)}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <Badge tone={machine.buildCount > 0 ? 'ok' : 'neutral'}>{machine.buildCount} build</Badge>
                <div className="tiny dim mono" style={{ marginTop: 4 }}>
                  {machine.fingerprint.slice(0, 10)}
                </div>
              </div>
            </button>
          ))}
        </div>

        <div>
          {busy && <Spinner label="carico lo storico" />}
          {!busy && detail && (
            <Card kicker="Cronologia" title={detail.machine.label}>
              <div className="tiny dim mono" style={{ marginBottom: 10, overflowWrap: 'anywhere' }}>
                fingerprint {detail.machine.fingerprint}
              </div>
              {detail.builds.length === 0 && <div className="small muted">Nessuna build registrata.</div>}
              {detail.builds.map((build) => (
                <div key={build.id} style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 10, marginTop: 10 }}>
                  <div className="spread">
                    <div>
                      <div style={{ fontWeight: 600 }}>{build.macosName}</div>
                      <div className="tiny dim">
                        {formatDate(build.createdAt)} · OpenCore {build.openCoreVersion} · {build.kexts.length} kext
                      </div>
                    </div>
                    <Badge tone={build.status === 'ready' ? 'ok' : build.status === 'reused' ? 'info' : 'warn'}>
                      {build.status}
                    </Badge>
                  </div>
                  <div className="row" style={{ marginTop: 8 }}>
                    <button className="btn btn-sm" onClick={() => onOpen(build.efiPath)}>
                      Apri EFI
                    </button>
                    <button className="btn btn-sm btn-primary" onClick={() => onReuse(build.id)}>
                      Riutilizza
                    </button>
                  </div>
                </div>
              ))}
            </Card>
          )}
          {!busy && !detail && machines.length > 0 && (
            <Empty title="Seleziona una macchina">Qui vedrai le configurazioni salvate.</Empty>
          )}
        </div>
      </div>
    </div>
  )
}
