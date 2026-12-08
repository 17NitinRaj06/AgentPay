import { useState } from 'react'

interface AccessDeniedPageProps {
  email: string | null
  onRetry: () => Promise<void>
  onSignOut: () => Promise<void>
}

export function AccessDeniedPage({ email, onRetry, onSignOut }: AccessDeniedPageProps) {
  const [busy, setBusy] = useState(false)

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="ui-authbar">
        <div className="ui-authbar__inner">
          <a href="/" className="ui-topbar__brand" aria-label="AgentUPI Vault home">
            <img src="/logo-brand.png" alt="AgentUPI" />
          </a>
          <a href="/" className="ui-authbar__link">Back to home</a>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="flex flex-1 items-center justify-center px-6 py-16">
        <section className="ui-card w-full max-w-[26rem] p-8">
          <h1 className="text-xl">Access denied</h1>
          <p className="mt-2 text-sm text-ink-2">
            This account is signed in but does not hold the owner claim, so the vault and its data stay hidden.
          </p>
          {email ? (
            <p className="mt-4 rounded-md bg-recessed px-3 py-2 text-sm">
              <span className="text-ink-2">Signed in as </span>
              <span className="font-semibold text-ink">{email}</span>
            </p>
          ) : null}
          <div className="mt-6 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              aria-busy={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await onRetry()
                } finally {
                  setBusy(false)
                }
              }}
              className="ui-btn ui-btn-primary"
            >
              {busy ? 'Checking.' : 'Check again'}
            </button>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="ui-btn ui-btn-secondary"
            >
              Sign out
            </button>
          </div>
          <p className="mt-6 text-xs text-ink-2">
            An operator grants the owner claim with <span className="num">scripts/set_owner_claim.py</span>. Refresh after it is granted.
          </p>
        </section>
      </main>
    </div>
  )
}
