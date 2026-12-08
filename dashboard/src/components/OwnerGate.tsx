import { type ReactNode, useEffect } from 'react'

import { useAuth } from '../auth/auth-context-value'
import { useHashRoute } from '../lib/router'
import { AppShell } from './AppShell'
import { AccessDeniedPage } from '../screens/AccessDeniedPage'
import { LandingPage } from '../screens/LandingPage'
import { SignInPage } from '../screens/SignInPage'

const LANDING_HASHES = new Set(['/', '/landing', '/about', '/how-it-works', '/usage', '/controls', '/faq', '/product', '/developers'])

/**
 * Auth gate: only a Firebase user with the owner custom claim reaches the
 * shell. Claim checks run on every ID token change, so a revoked claim removes
 * owner screens on the next refresh.
 */
export function OwnerGate({ children }: { children: ReactNode }) {
  const { status, user, signOut, refreshClaim } = useAuth()
  const path = useHashRoute()
  const own = status === 'owner' && user !== null

  useEffect(() => {
    if (status === 'denied') {
      document.title = 'Access denied · AgentUPI Vault'
    } else if (status === 'signed-out' || status === 'loading') {
      document.title = 'AgentUPI Vault'
    }
  }, [status])

  if (status === 'loading' || status === 'checking-claim') {
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas px-6">
        <main id="main" tabIndex={-1} className="w-full max-w-sm text-center">
          <p className="text-sm text-ink-2" role="status">
            Checking your session
          </p>
        </main>
      </div>
    )
  }

  if (status === 'signed-out' || !user) {
    const pathname = window.location.pathname.replace(/\/+$/, '') || '/'
    if (pathname === '/sign-in' || path === '/signin') {
      return <SignInPage />
    }
    if (pathname === '/' || pathname === '/welcome' || LANDING_HASHES.has(path)) {
      return <LandingPage />
    }
    return <SignInPage />
  }

  if (status === 'denied') {
    return <AccessDeniedPage email={user.email} onSignOut={signOut} onRetry={refreshClaim} />
  }

  return (
    <AppShell user={user} onSignOut={signOut}>
      {own ? children : null}
    </AppShell>
  )
}
