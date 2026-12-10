import type { HardwareProfile, VersionOption } from '../../shared/types'
import { Badge, Card } from './ui'

interface Props {
  profile: HardwareProfile
  versions: VersionOption[]
  selectedId: string
  onSelect: (id: string) => void
}

const SUPPORT_LABEL: Record<VersionOption['support'], string> = {
  native: 'supporto nativo',
  community: 'community',
  unsupported: 'non compatibile'
}

export function StepVersion({ profile, versions, selectedId, onSelect }: Props): JSX.Element {
  const recommended = versions.find((version) => version.recommended)
  const selected = versions.find((version) => version.id === selectedId)

  return (
    <div>
      <div className="kicker">Passo 03 — versione macOS</div>
      <h1 className="h1">Quale macOS su questa macchina?</h1>
      <p className="lede">
        La scelta consigliata nasce dall’analisi di CPU, GPU e firmware. Puoi cambiarla, ma solo fra le versioni
        che non hanno incompatibilità bloccanti: le altre vengono disattivate con il motivo.
      </p>

      {recommended && (
        <div className="note acid" style={{ marginTop: 16 }}>
          <b>Consigliata: {recommended.name}</b> — {recommended.warnings === 0 ? 'nessun avviso' : `${recommended.warnings} avvisi`}.
          {selected && selected.id !== recommended.id ? ` Hai scelto ${selected.name}.` : ''}
        </div>
      )}

      <div className="section grid cols-3">
        {versions.map((version) => (
          <button
            key={version.id}
            className="version"
            data-selected={version.id === selectedId}
            disabled={!version.supported}
            onClick={() => onSelect(version.id)}
          >
            <div className="spread">
              <span className="version-name">{version.name}</span>
              {version.recommended && <Badge tone="acid">consigliata</Badge>}
            </div>
            <div className="row">
              <Badge tone={version.supported ? (version.support === 'native' ? 'ok' : 'info') : 'bad'}>
                {SUPPORT_LABEL[version.support]}
              </Badge>
              {version.supported ? (
                <span className="tiny dim">
                  {version.blockers} bloccanti · {version.warnings} avvisi
                </span>
              ) : (
                <span className="tiny" style={{ color: 'var(--red)' }}>
                  {version.blockers} bloccanti
                </span>
              )}
            </div>
            <div className="version-notes">
              {version.notes.map((note) => (
                <span key={note}>· {note}</span>
              ))}
            </div>
          </button>
        ))}
      </div>

      <div className="section">
        <Card kicker="Macchina" title={profile.label}>
          <div className="small muted">
            {profile.cpu.cores} core · {profile.memoryGb} GB RAM · {profile.gpus.map((gpu) => gpu.model).join(' / ') || 'GPU sconosciuta'}
          </div>
        </Card>
      </div>
    </div>
  )
}
