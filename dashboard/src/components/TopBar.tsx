import { useEffect, useRef, useState } from 'react'

import { ConfirmDialog } from './ConfirmDialog'
import { StatusChip } from './StatusChip'
import { vaultStatusVariant } from './status-variant'
import type { VaultState } from '../hooks/useVaultOverview'

interface TopBarProps {
  vault: VaultState
  onToggleFreeze: () => Promise<void>
  email: string | null
  name: string | null
  uid?: string | null
  onSignOut: () => void
  statusMessage?: string | null
  onDismissStatus?: () => void
}

export function TopBar({ vault, onToggleFreeze, email, name, uid, onSignOut, statusMessage, onDismissStatus }: TopBarProps) {
  const [confirming, setConfirming] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const status = vault.overview?.status
  const frozen = status === 'FROZEN'
  const canOperate = status !== undefined
  const displayName = name?.trim() || null
  const displayEmail = email?.trim() || null
  const uidText = uid?.trim() || ''
  const shortUid = uidText ? uidText.slice(0, 8) : ''
  const accountLabel = displayName || displayEmail || 'Owner'
  const accountSecondary = displayName && displayEmail ? displayEmail : (!displayName && !displayEmail && shortUid ? shortUid : null)
  const initial = (displayName || displayEmail || 'O').charAt(0).toUpperCase()

  useEffect(() => {
    if (!menuOpen) return
    const onPointer = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        menuButtonRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  return (
    <div className="ui-topbar">
      <div className="ui-topbar__inner">
        <div className="ui-topbar__left">
          <a href="#/" className="ui-topbar__brand" aria-label="AgentUPI Vault home">
            <img src="/logo-brand.png" alt="AgentUPI" />
          </a>
        </div>

        <div className="ui-topbar__actions">
          {status ? (
            <StatusChip
              label={frozen ? 'Vault frozen' : 'Vault active'}
              variant={vaultStatusVariant(status)}
            />
          ) : (
            <span className="text-sm text-ink-3">Status unavailable</span>
          )}
          <button
            type="button"
            disabled={!canOperate || vault.operating}
            aria-busy={vault.operating}
            onClick={() => setConfirming(true)}
            className={frozen ? 'ui-btn ui-btn-sm ui-btn-primary ui-topbar__freeze' : 'ui-btn ui-btn-sm ui-btn-secondary ui-topbar__freeze ui-topbar__freeze--danger'}
          >
            {frozen ? 'Unfreeze' : 'Freeze'}
          </button>
          <span className="ui-topbar__divider" aria-hidden="true" />
          <div className="ui-account" ref={menuRef}>
            <button
              ref={menuButtonRef}
              type="button"
              aria-label="Account menu"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls={menuOpen ? 'account-menu' : undefined}
              onClick={() => setMenuOpen((open) => !open)}
              className="ui-account__trigger"
            >
              <span aria-hidden="true">{initial}</span>
            </button>
            {menuOpen ? (
              <div id="account-menu" role="menu" aria-label="Account" className="ui-account__menu">
                <div className="ui-account__meta">
                  <p className="ui-account__name">{accountLabel}</p>
                  {accountSecondary ? <p className={displayName && displayEmail ? 'ui-account__email' : 'ui-account__uid'}>{accountSecondary}</p> : null}
                </div>
                <button
                  type="button"
                  role="menuitem"
                  className="ui-account__item"
                  onClick={() => {
                    setMenuOpen(false)
                    onSignOut()
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                      event.preventDefault()
                      ;(event.currentTarget as HTMLButtonElement).focus()
                    }
                  }}
                >
                  Sign out
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {statusMessage ? (
        <div className="ui-topbar__status" role="status">
          <p>{statusMessage}</p>
          <button type="button" onClick={onDismissStatus} className="ui-btn ui-btn-sm ui-btn-ghost">
            Dismiss
          </button>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirming}
        title={frozen ? 'Unfreeze the vault?' : 'Freeze the vault?'}
        message={
          frozen
            ? 'Unfreezing allows agents to send new payment requests again. Pending approvals stay pending until acted on.'
            : 'Freezing blocks every new payment attempt from every agent. Pending approvals cannot settle while frozen.'
        }
        confirmLabel={frozen ? 'Unfreeze vault' : 'Freeze vault'}
        tone={frozen ? 'default' : 'danger'}
        busy={vault.operating}
        onConfirm={async () => {
          await onToggleFreeze()
          setConfirming(false)
        }}
        onCancel={() => {
          if (!vault.operating) {
            setConfirming(false)
          }
        }}
      />
    </div>
  )
}