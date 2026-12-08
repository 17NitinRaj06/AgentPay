import { useEffect, useRef, type ReactNode } from 'react'
import type { User } from 'firebase/auth'

import { useVaultOverview } from '../hooks/useVaultOverview'
import { useHashRoute } from '../lib/router'
import { findRoute } from '../routes'
import { useNotice } from './notice-context'
import { NavStrip, SideNav } from './SideNav'
import { TopBar } from './TopBar'
import { VaultContext } from './VaultContext'

interface ShellProps {
  user: User
  onSignOut: () => void
  children: ReactNode
}

export function AppShell({ user, onSignOut, children }: ShellProps) {
  const vault = useVaultOverview()
  const { notice, setNotice } = useNotice()
  const path = useHashRoute()
  const title = findRoute(path)?.label ?? 'AgentUPI Vault'
  const previousPath = useRef(path)

  useEffect(() => {
    if (previousPath.current !== path) {
      previousPath.current = path
      document.getElementById('main')?.focus()
    }
  }, [path])

  return (
    <VaultContext.Provider value={vault}>
      <div className="ui-shell">
        <a
          href="#main"
          onClick={(event) => {
            event.preventDefault()
            document.getElementById('main')?.focus()
          }}
          className="sr-only-focusable"
        >
          Skip to content
        </a>
        <TopBar
          vault={vault}
          email={user.email}
          name={user.displayName}
          uid={user.uid}
          onSignOut={onSignOut}
          statusMessage={notice?.kind === 'status' ? notice.message : null}
          onDismissStatus={() => setNotice(null)}
          onToggleFreeze={async () => {
            const frozen = vault.overview?.status === 'FROZEN'
            try {
              const status = await vault.setFrozen(!frozen)
              setNotice({
                kind: 'status',
                message:
                  status === 'FROZEN'
                    ? 'Vault frozen. New payments are blocked.'
                    : 'Vault unfrozen. Payments can settle again.',
              })
            } catch {
              setNotice({
                kind: 'alert',
                message: 'The status change did not complete. Sign in again if prompted, then retry.',
              })
            }
          }}
        />
        <div aria-live="assertive" aria-atomic="true" className="ui-alert-region">
          {notice?.kind === 'alert' ? (
            <p className="ui-alert-banner">{notice.message}</p>
          ) : null}
        </div>
        <NavStrip path={path} pendingCount={vault.overview?.pending_count ?? 0} />
        <div className="ui-shell__body">
          <SideNav path={path} pendingCount={vault.overview?.pending_count ?? 0} />
          <main
            id="main"
            tabIndex={-1}
            aria-label={title}
            className="ui-main focus:outline-none"
          >
            {children}
          </main>
        </div>
      </div>
    </VaultContext.Provider>
  )
}