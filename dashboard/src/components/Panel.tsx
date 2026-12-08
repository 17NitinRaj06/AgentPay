import { useId, type ReactNode } from 'react'

interface PanelProps {
  title?: string
  description?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}

export function Panel({ title, description, actions, children, className = '' }: PanelProps) {
  const headingId = useId()
  return (
    <section aria-labelledby={title ? headingId : undefined} className={`ui-card ${className}`}>
      {title ? (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-6 py-4">
          <div className="flex flex-col gap-1">
            <h2 id={headingId} className="text-md font-semibold text-ink">
              {title}
            </h2>
            {description ? <p className="max-w-[72ch] text-sm text-ink-3">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className="p-6">{children}</div>
    </section>
  )
}
