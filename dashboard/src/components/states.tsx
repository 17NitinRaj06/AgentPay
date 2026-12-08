import type { ReactNode } from 'react'

export function LoadingState({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="flex flex-col gap-3 py-4">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="flex animate-pulse flex-col gap-2.5">
        <div className="h-3.5 w-2/3 rounded bg-recessed" />
        <div className="h-3.5 w-1/2 rounded bg-recessed" />
        <div className="h-3.5 w-3/4 rounded bg-recessed" />
      </div>
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      <p className="max-w-[52ch] text-sm text-ink-2">{description}</p>
      {action}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="ui-callout ui-callout-danger flex flex-col items-start gap-3">
      <p>{message}</p>
      {onRetry ? (
        <button type="button" onClick={onRetry} className="ui-btn ui-btn-sm ui-btn-danger-outline">
          Retry
        </button>
      ) : null}
    </div>
  )
}
