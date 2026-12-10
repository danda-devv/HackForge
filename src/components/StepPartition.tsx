import type { DriveInfo, HardwareProfile, PartitionPlan } from '../../shared/types'
import type { WizardOptions } from '../wizard'
import { Badge, Card, Field, Spinner } from './ui'

interface Props {
  profile: HardwareProfile
  drives: DriveInfo[]
  options: WizardOptions
  plan: PartitionPlan | null
  busy: boolean
  onOptions: (patch: Partial<WizardOptions>) => void
  onReload: () => void
  onPlan: () => void
}

const SIZES = [60, 120, 256, 400]

export function StepPartition({ profile, drives, options, plan, busy, onOptions, onReload, onPlan }: Props): JSX.Element {
  const target = drives.find((drive) => drive.device === options.targetDevice)
  const usb = drives.find((drive) => drive.device === options.usbDevice)
  const internal = drives.filter((drive) => !drive.removable)
  const removable = drives.filter((drive) => drive.removable)

  return (
    <div>
      <div className="kicker">Passo 02 — spazio e avvio</div>
      <h1 className="h1">Dove mettiamo macOS?</h1>
      <p className="lede">
        Scegli il disco che ospiterà macOS, quanto spazio lasciargli e la chiavetta da preparare. HackForge
        calcola lo spazio da liberare e genera i comandi: non tocca i tuoi dischi finché non li esegui tu.
      </p>

      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn btn-ghost btn-sm" onClick={onReload} disabled={busy}>
          Ricarica dischi
        </button>
        {busy && <Spinner label="lettura dischi" />}
        {drives.length === 0 && <span className="dim small">Nessun disco elencato (servono permessi sufficienti).</span>}
      </div>

      <div className="section grid cols-2">
        <Card kicker="Disco di destinazione" title={target ? target.model : 'Nessun disco selezionato'}>
          <Field label="Disco interno" hint="Il disco dove installerai macOS e, se vuoi, il bootloader.">
            <select value={options.targetDevice} onChange={(event) => onOptions({ targetDevice: event.target.value })}>
              <option value="">— seleziona —</option>
              {internal.map((drive) => (
                <option key={drive.device} value={drive.device}>
                  {drive.model} · {drive.sizeGb} GB · {drive.bus} {drive.isSystem ? '(sistema attuale)' : ''}
                </option>
              ))}
              {internal.length === 0 &&
                drives.map((drive) => (
                  <option key={drive.device} value={drive.device}>
                    {drive.model} · {drive.sizeGb} GB
                  </option>
                ))}
            </select>
          </Field>

          <div style={{ height: 12 }} />
          <Field label="Chiavetta USB" hint="Verrà cancellata dallo script: scegli quella giusta.">
            <select value={options.usbDevice} onChange={(event) => onOptions({ usbDevice: event.target.value })}>
              <option value="">— nessuna / la preparo dopo —</option>
              {removable.map((drive) => (
                <option key={drive.device} value={drive.device}>
                  {drive.model} · {drive.sizeGb} GB · {drive.device}
                </option>
              ))}
            </select>
          </Field>

          {target && target.children.length > 0 && (
            <>
              <div style={{ height: 12 }} />
              <Field label="Partizione da ridurre" hint="Serve solo se lo spazio libero non basta.">
                <select
                  value={options.shrinkPartition}
                  onChange={(event) => onOptions({ shrinkPartition: event.target.value })}
                >
                  <option value="">— automatica —</option>
                  {target.children.map((part) => (
                    <option key={part.device} value={part.device}>
                      {part.device} · {part.filesystem || 'fs ?'} · {part.sizeGb} GB
                    </option>
                  ))}
                </select>
              </Field>
            </>
          )}
        </Card>

        <Card kicker="Spazio per macOS" title={`${options.macosSizeGb} GB`}>
          <input
            type="range"
            min={40}
            max={500}
            step={10}
            value={options.macosSizeGb}
            onChange={(event) => onOptions({ macosSizeGb: Number(event.target.value) })}
            aria-label="Spazio per macOS in GB"
          />
          <div className="row" style={{ marginTop: 8 }}>
            {SIZES.map((size) => (
              <button
                key={size}
                className="btn btn-sm"
                onClick={() => onOptions({ macosSizeGb: size })}
                disabled={size === options.macosSizeGb}
              >
                {size} GB
              </button>
            ))}
          </div>
          <div className="tiny dim" style={{ marginTop: 10 }}>
            L’installer richiede almeno 40 GB; con 120 GB convivono macOS, aggiornamenti e qualche app.
          </div>
        </Card>
      </div>

      <div className="section">
        <Card kicker="Schema di avvio" title="Vuoi mantenere il sistema attuale?">
          <div className="radio-grid">
            {[
              { id: 'single', title: 'Solo macOS', sub: 'Cancella il disco selezionato' },
              { id: 'dual', title: 'Dual boot', sub: 'macOS + sistema attuale' },
              { id: 'triple', title: 'Triple boot', sub: 'macOS + 2 sistemi' }
            ].map((mode) => (
              <label key={mode.id} className="choice" data-selected={options.bootMode === mode.id}>
                <input
                  type="radio"
                  name="bootmode"
                  checked={options.bootMode === mode.id}
                  onChange={() => onOptions({ bootMode: mode.id as WizardOptions['bootMode'] })}
                />
                <span>
                  <span className="choice-title">{mode.title}</span>
                  <span className="choice-sub" style={{ display: 'block' }}>
                    {mode.sub}
                  </span>
                </span>
              </label>
            ))}
          </div>

          {options.bootMode !== 'single' && (
            <>
              <div style={{ height: 12 }} />
              <Field label="Sistema già presente">
                <select
                  value={options.existingOs}
                  onChange={(event) => onOptions({ existingOs: event.target.value as WizardOptions['existingOs'] })}
                >
                  <option value="windows">Windows</option>
                  <option value="linux">Linux</option>
                  <option value="both">Windows + Linux</option>
                  <option value="none">Nessuno</option>
                </select>
              </Field>
            </>
          )}

          <div className="row" style={{ marginTop: 16 }}>
            <button className="btn btn-primary" onClick={onPlan} disabled={!target || busy}>
              Calcola il piano
            </button>
            {busy && <Spinner label="calcolo" />}
            {!target && <span className="dim small">Seleziona prima un disco.</span>}
          </div>
        </Card>
      </div>

      {plan && (
        <div className="section fade">
          <Card
            kicker="Piano di partizionamento"
            title={`${plan.freeSpaceGb} GB già liberi sul disco`}
            actions={<Badge tone="warn">comandi da eseguire manualmente</Badge>}
          >
            <div className="stack">
              {plan.summary.map((line) => (
                <div key={line} className="small">
                  · {line}
                </div>
              ))}
            </div>

            <div className="divider" />

            <div className="stack">
              {plan.steps.map((step, index) => (
                <div key={step.title}>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="mono tiny dim">{String(index + 1).padStart(2, '0')}</span>
                    <b>{step.title}</b>
                    {step.destructive && <Badge tone="bad">distruttivo</Badge>}
                  </div>
                  <div className="small muted" style={{ margin: '4px 0 0 26px' }}>
                    {step.detail}
                  </div>
                  {step.command && <pre className="terminal" style={{ marginLeft: 26, marginTop: 8 }}>{step.command}</pre>}
                </div>
              ))}
            </div>

            {plan.warnings.length > 0 && (
              <div className="note" style={{ marginTop: 14 }}>
                <b>Prima di procedere</b>
                <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                  {plan.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="tiny dim" style={{ marginTop: 12 }}>
              I comandi completi e lo script della chiavetta vengono salvati nella cartella di lavoro insieme alle
              istruzioni, alla fine della preparazione.
              {usb ? ` USB scelta: ${usb.device}.` : ''} Portatile: {profile.laptop ? 'sì' : 'no'}.
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
