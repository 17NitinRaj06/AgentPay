import { useEffect, useId, useRef } from 'react'

import { CopyButton } from './CopyButton'

interface TokenRevealDialogProps {
  open: boolean
  token: string
  agentName: string
  onClose: () => void
}

export function TokenRevealDialog({ open, token, agentName, onClose }: TokenRevealDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()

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

  return (
    <dialog aria-modal="true"
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
      className="ui-dialog"
    >
      <div className="ui-dialog__panel">
        <div className="ui-dialog__body">
          <h2 id={titleId} className="ui-dialog__title">
            Agent token for {agentName}
          </h2>
          <p id={descriptionId} className="ui-dialog__message">
            Copy this token now. It is shown once and cannot be retrieved later. Store it in the agent&apos;s secret
            configuration, not in chat logs.
          </p>
          <code className="ui-code ui-dialog__token">{token}</code>
        </div>
        <div className="ui-dialog__actions ui-dialog__actions--between">
          <CopyButton value={token} label="Copy token" />
          <button type="button" onClick={onClose} className="ui-btn ui-btn-primary">
            Done
          </button>
        </div>
      </div>
    </dialog>
  )
}
