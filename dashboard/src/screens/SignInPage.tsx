import { useState } from 'react'
import { useAuth } from '../auth/auth-context-value'

export function SignInPage() {
  const { signIn } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSignIn() {
    setBusy(true)
    setError(null)
    try {
      await signIn()
    } catch {
      setError('Sign-in was not completed. Try again.')
    } finally {
      setBusy(false)
    }
  }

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
        <section className="ui-card w-full max-w-[440px] p-8">
          <h1 className="text-xl">Owner sign-in</h1>
          <p className="mt-2 text-sm text-ink-2">
            Sign in with the Google account that holds the owner claim for this vault.
          </p>
          <button
            type="button"
            onClick={handleSignIn}
            disabled={busy}
            aria-busy={busy}
            className="ui-btn ui-btn-primary mt-6 w-full"
          >
            {busy ? 'Signing in.' : 'Continue with Google'}
          </button>
          <div role="alert" aria-live="assertive" className="mt-3 text-sm text-danger-ink">
            {error}
          </div>
          <p className="mt-6 text-xs text-ink-2">
            Owner access comes from a custom claim set by an operator. Accounts without it see an access-denied screen.
          </p>
        </section>
      </main>
    </div>
  )
}
