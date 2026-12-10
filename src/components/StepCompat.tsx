import { useState } from 'react'
import type { AiInsight, CompatIssue, CompatReport } from '../../shared/types'
import { Badge, Bar, Card, SeverityMark, Spinner } from './ui'

interface Props {
  report: CompatReport
  advice: AiInsight | null
  aiBusy: boolean
  question: string
  allowPartial: boolean
  onQuestion: (value: string) => void
  onAdvise: () => void
  onAllowPartial: (value: boolean) => void
}

const ORDER: Record<CompatIssue['severity'], number> = { blocker: 0, warning: 1, info: 2 }
const COMPONENT_LABEL: Record<CompatIssue['component'], string> = {
  cpu: 'CPU',
  gpu: 'GPU',
  wifi: 'Wi-Fi',
  ethernet: 'Ethernet',
  audio: 'Audio',
  storage: 'Storage',
  usb: 'USB',
  firmware: 'Firmware',
  board: 'Scheda',
  other: 'Sistema'
}

function IssueCard({ issue }: { issue: CompatIssue }): JSX.Element {
  return (
    <div className={`issue sev-${issue.severity}`}>
      <div className="issue-top">
        <SeverityMark severity={issue.severity} />
        <span className="issue-title">{issue.title}</span>
        <span className="chip" style={{ marginLeft: 'auto' }}>
          {COMPONENT_LABEL[issue.component]}
        </span>
      </div>
      <div className="issue-detail">{issue.detail}</div>
      {issue.affected && (
        <div className="tiny dim" style={{ marginTop: 4 }}>
          Componente: {issue.affected}
        </div>
      )}
      {issue.workaround && (
        <div className="issue-extra">
          <b>Workaround:</b> {issue.workaround}
        </div>
      )}
      {issue.replacement && (
        <div className="issue-extra">
          <div className="replacement">
            <span className="dim">Ricambio consigliato:</span>
            <b>{issue.replacement.product}</b>
            {issue.replacement.priceHint && <span className="dim">· {issue.replacement.priceHint}</span>}
          </div>
          <div className="tiny muted" style={{ marginTop: 3 }}>
            {issue.replacement.why}
          </div>
        </div>
      )}
    </div>
  )
}

export function StepCompat({
  report,
  advice,
  aiBusy,
  question,
  allowPartial,
  onQuestion,
  onAdvise,
  onAllowPartial
}: Props): JSX.Element {
  const [showModules, setShowModules] = useState(false)
  const sorted = [...report.issues].sort((a, b) => ORDER[a.severity] - ORDER[b.severity])
  const kexts = report.modules.filter((module) => module.kind === 'kext')
  const drivers = report.modules.filter((module) => module.kind !== 'kext')
  const replacementCount = report.issues.filter((issue) => issue.replacement).length

  return (
    <div>
      <div className="kicker">Passo 04 — controllo incrociato</div>
      <h1 className="h1">Compatibilità di {report.versionName}.</h1>
      <p className="lede">
        Ogni componente viene verificato contro la versione scelta: CPU e istruzioni, GPU e accelerazione,
        Wi-Fi, Ethernet, audio, storage e firmware. I kext vengono decisi da queste regole, non dal caso.
      </p>

      <div className="section grid cols-3">
        <Card kicker="Verdetto">
          <div className="spread">
            <span className="h2" style={{ margin: 0 }}>
              {report.verdict === 'go' ? 'Procedi' : report.verdict === 'risky' ? 'Procedi con attenzione' : 'Bloccato'}
            </span>
            <Badge tone={report.verdict === 'go' ? 'ok' : report.verdict === 'risky' ? 'warn' : 'bad'}>
              {report.score}/100
            </Badge>
          </div>
          <div style={{ marginTop: 12 }}>
            <Bar
              value={report.score}
              tone={report.verdict === 'go' ? 'acid' : report.verdict === 'risky' ? 'amber' : 'red'}
            />
          </div>
          <div className="tiny dim" style={{ marginTop: 8 }}>
            {report.blockers} bloccanti · {report.warnings} avvisi · {report.issues.length} controlli
          </div>
        </Card>
        <Card kicker="Ricambi">
          <div className="h2" style={{ margin: 0 }}>
            {replacementCount}
          </div>
          <div className="small muted" style={{ marginTop: 6 }}>
            Componenti con un sostituto compatibile consigliato.
          </div>
        </Card>
        <Card kicker="Moduli">
          <div className="h2" style={{ margin: 0 }}>
            {kexts.length} kext
          </div>
          <div className="small muted" style={{ marginTop: 6 }}>
            {drivers.length} driver/tool OpenCore previsti.
          </div>
        </Card>
      </div>

      <div className="section">
        <Card kicker="Analisi" title="Cosa funziona e cosa no">
          {sorted.length === 0 && <div className="muted small">Nessun problema rilevato.</div>}
          {sorted.map((issue) => (
            <IssueCard key={issue.id} issue={issue} />
          ))}
        </Card>
      </div>

      <div className="section">
        <Card
          kicker="Moduli precompilati"
          title={`${report.modules.length} componenti selezionati`}
          actions={
            <button className="btn btn-ghost btn-sm" onClick={() => setShowModules((value) => !value)}>
              {showModules ? 'Nascondi' : 'Mostra elenco'}
            </button>
          }
        >
          <div className="chips">
            {kexts.map((module) => (
              <span key={module.id} className={`chip ${module.required ? 'req' : ''}`}>
                {module.name}
              </span>
            ))}
            {kexts.length === 0 && <span className="small muted">Nessun kext necessario.</span>}
          </div>
          {showModules && (
            <div style={{ marginTop: 14 }}>
              {report.modules.map((module) => (
                <div className="module-row" key={module.id}>
                  <div>
                    <div>{module.name}</div>
                    <div className="tiny dim">{module.source}</div>
                  </div>
                  <div className="small muted">
                    {module.reason}
                    {module.required && <span className="acid tiny"> · obbligatorio</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="section">
        <Card
          kicker="Modello AI locale"
          title="Secondo parere, senza cloud"
          actions={
            <Badge tone={advice?.available ? 'ok' : 'neutral'}>
              {advice?.available ? advice.model : 'Ollama non attivo'}
            </Badge>
          }
        >
          <p className="small muted">
            Il modello locale (Ollama) commenta l’analisi e propone controlli extra. Non può annullare i
            verdetti deterministici: la compatibilità resta decisa dal motore di regole.
          </p>
          <div className="row" style={{ marginTop: 12 }}>
            <input
              type="text"
              value={question}
              placeholder="Es. questa GPU può causare schermo nero?"
              onChange={(event) => onQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !aiBusy) onAdvise()
              }}
              style={{ flex: 1, minWidth: 260 }}
            />
            <button className="btn" onClick={onAdvise} disabled={aiBusy}>
              {aiBusy ? 'Chiedo…' : 'Chiedi'}
            </button>
            {aiBusy && <Spinner />}
          </div>
          {advice && (
            <div className="terminal" style={{ marginTop: 12, maxHeight: 220 }}>
              {advice.summary}
              {advice.error && <div className="term-line" data-level="warn">{advice.error}</div>}
            </div>
          )}
        </Card>
      </div>

      {report.blockers > 0 && (
        <div className="section">
          <Card kicker="Deroga" title={`${report.blockers} incompatibilità bloccanti`}>
            <label className="choice" data-selected={allowPartial} style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={allowPartial} onChange={(event) => onAllowPartial(event.target.checked)} />
              <span>
                <span className="choice-title">Prepara comunque la EFI</span>
                <span className="choice-sub" style={{ display: 'block' }}>
                  La macchina potrebbe non avviarsi o non avere accelerazione grafica. Ogni avviso resterà scritto
                  nelle istruzioni.
                </span>
              </span>
            </label>
          </Card>
        </div>
      )}
    </div>
  )
}
