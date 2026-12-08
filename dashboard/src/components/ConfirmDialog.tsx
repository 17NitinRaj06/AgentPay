import { useEffect, useId, useRef, type ReactNode } from 'react'

export type ConfirmTone = 'default' | 'danger'

interface ConfirmDialogProps {
  open: boolean
  title: string
  message: ReactNode
  confirmLabel: string
  cancelLabel?: string
  tone?: ConfirmTone
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Native <dialog aria-modal="true"> modal: focus trap, Esc-to-close, inert background and focus
 * restore come from the platform. We only add labels and busy state.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const messageId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) {
      return
    }
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  const confirmClasses = tone === 'danger' ? 'ui-btn ui-btn-danger' : 'ui-btn ui-btn-primary'

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={messageId}
      className="ui-dialog"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) {
          onCancel()
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onCancel()
        }
      }}
    >
      <form
        method="dialog"
        className="ui-dialog__panel"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) {
            onConfirm()
          }
        }}
      >
        <div className="ui-dialog__body">
          <h2 id={titleId} className="ui-dialog__title">
            {title}
          </h2>
          <div id={messageId} className="ui-dialog__message">
            {message}
          </div>
        </div>
        <div className="ui-dialog__actions">
          <button type="button" className="ui-btn ui-btn-secondary" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="submit" className={confirmClasses} disabled={busy} aria-busy={busy}>
            {busy ? `${confirmLabel}.` : confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  )
}
