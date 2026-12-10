import type { ReactNode } from 'react'

type Tone = 'neutral' | 'ok' | 'warn' | 'bad' | 'info' | 'acid'

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }): JSX.Element {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

export function Card({
  kicker,
  title,
  actions,
  children,
  className = ''
}: {
  kicker?: string
  title?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  className?: string
}): JSX.Element {
  return (
    <section className={`card ${className}`}>
      {(kicker || title || actions) && (
        <header className="card-head">
          <div>
            {kicker && <div className="kicker">{kicker}</div>}
            {title && <h3 className="card-title">{title}</h3>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

export function Spec({ label, value, hint }: { label: string; value: ReactNode; hint?: string }): JSX.Element {
  return (
    <div className="spec">
      <div className="spec-label">{label}</div>
      <div className="spec-value">{value}</div>
      {hint && <div className="spec-hint">{hint}</div>}
    </div>
  )
}

export function Field({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: ReactNode
}): JSX.Element {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}

export function Spinner({ label }: { label?: string }): JSX.Element {
  return (
    <span className="spinner" role="status">
      <span className="spinner-dot" />
      {label && <span>{label}</span>}
    </span>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }): JSX.Element {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {children && <div className="empty-body">{children}</div>}
    </div>
  )
}

export function SeverityMark({ severity }: { severity: 'blocker' | 'warning' | 'info' }): JSX.Element {
  return <span className={`sev-mark sev-${severity}`} aria-hidden="true" />
}

export function Bar({ value, tone = 'acid' }: { value: number; tone?: 'acid' | 'amber' | 'red' }): JSX.Element {
  return (
    <div className={`bar bar-${tone}`} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}

export function Kbd({ children }: { children: ReactNode }): JSX.Element {
  return <span className="kbd">{children}</span>
}
