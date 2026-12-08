import { useEffect, useState } from 'react'

import { Badge } from '../components/Badge'
import { MoneyText } from '../components/MoneyText'
import { SimBanner } from '../components/SimBanner'
import { ErrorState, LoadingState } from '../components/states'
import { ownerApi, type TopUpConfirmResponse, type TopUpStatusResponse } from '../lib/api'
import { describeApiError } from '../lib/errors'
import { formatTimestamp } from '../lib/format'

function paymentRef(): string | null {
  return new URLSearchParams(window.location.search).get('ref')
}

export function SimPayPage() {
  const ref = paymentRef()
  const [status, setStatus] = useState<TopUpStatusResponse | null>(null)
  const [loading, setLoading] = useState(ref !== null)
  const [error, setError] = useState<string | null>(ref === null ? 'Missing payment reference.' : null)
  const [confirming, setConfirming] = useState(false)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState<TopUpConfirmResponse | null>(null)

  useEffect(() => {
    if (!ref) {
      return
    }
    let active = true
    ownerApi
      .topupStatus(ref)
      .then((result) => {
        if (active) setStatus(result)
      })
      .catch((requestError) => {
        if (active) setError(describeApiError(requestError))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [ref])

  async function confirm() {
    if (!ref) {
      return
    }
    setConfirming(true)
    setConfirmError(null)
    try {
      const result = await ownerApi.confirmTopup(ref)
      setConfirmed(result)
      setStatus((current) =>
        current
          ? { ...current, status: 'CONFIRMED', utr: result.utr, balance_paise: result.balance_paise }
          : current,
      )
    } catch (requestError) {
      setConfirmError(describeApiError(requestError))
    } finally {
      setConfirming(false)
    }
  }

  const shownStatus = status?.status ?? (confirmed ? 'CONFIRMED' : null)
  const shownUtr = confirmed?.utr ?? status?.utr
  const shownBalance = confirmed?.balance_paise ?? status?.balance_paise

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      <header className="border-b border-border bg-surface px-6 py-4">
        <div className="mx-auto flex max-w-[1120px] items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <img src="/agentupi-wordmark-blue.png" alt="" className="h-7 w-auto" />
            <span className="sr-only">AgentUPI Vault</span>
          </div>
          <SimBanner />
        </div>
      </header>

      <main id="main" className="flex flex-1 items-center justify-center px-6 py-12">
        <section aria-labelledby="sim-pay-title" className="ui-card w-full max-w-xl p-8">
          <h1 id="sim-pay-title" className="text-xl">
            Simulated payment
          </h1>
          <p className="mt-2 text-sm text-ink-2">
            This is a fake payment confirmation screen. No real UPI app, VPA or funds are involved.
          </p>

          {loading ? <LoadingState label="Loading simulated payment" /> : null}
          {error ? <ErrorState message={error} /> : null}

          {status || confirmed ? (
            <div className="mt-6 flex flex-col gap-5">
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-lg bg-recessed p-5 text-sm">
                <dt className="text-ink-2">Amount</dt>
                <dd className="text-right">
                  <MoneyText paise={status?.amount_paise ?? 0} size="lg" />
                </dd>
                <dt className="text-ink-2">Reference</dt>
                <dd className="break-all font-mono text-xs">{ref}</dd>
                {status?.expires_at ? (
                  <>
                    <dt className="text-ink-2">Expires</dt>
                    <dd className="text-right text-xs">{formatTimestamp(status.expires_at)}</dd>
                  </>
                ) : null}
              </dl>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-ink-2">Status</span>
                {shownStatus ? (
                  <Badge
                    label={shownStatus === 'CONFIRMED' ? 'Confirmed' : shownStatus === 'EXPIRED' ? 'Expired' : 'Awaiting confirmation'}
                    variant={shownStatus === 'CONFIRMED' ? 'success' : shownStatus === 'EXPIRED' ? 'neutral' : 'warning'}
                  />
                ) : null}
              </div>

              {shownStatus === 'PENDING' ? (
                <button
                  type="button"
                  onClick={() => void confirm()}
                  disabled={confirming}
                  aria-busy={confirming}
                  className="ui-btn ui-btn-primary"
                >
                  {confirming ? 'Confirming.' : 'Confirm simulated payment'}
                </button>
              ) : null}

              {confirmError ? (
                <p role="alert" className="text-sm text-danger-ink">
                  {confirmError}
                </p>
              ) : null}

              {shownStatus === 'CONFIRMED' && shownUtr ? (
                <div role="status" className="ui-callout ui-callout-success p-4">
                  <p className="text-sm font-semibold">Simulated payment confirmed.</p>
                  <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                    <dt>UTR</dt>
                    <dd className="break-all font-mono text-xs">{shownUtr}</dd>
                    {shownBalance !== null && shownBalance !== undefined ? (
                      <>
                        <dt>New balance</dt>
                        <dd className="text-right">
                          <MoneyText paise={shownBalance} size="sm" />
                        </dd>
                      </>
                    ) : null}
                  </dl>
                </div>
              ) : null}

              {shownStatus === 'EXPIRED' ? (
                <p className="ui-callout ui-callout-info">
                  This simulated payment expired. Return to the dashboard and create a new top-up.
                </p>
              ) : null}
            </div>
          ) : null}

          <p className="mt-8 text-xs text-ink-2">
            <a href="/" className="font-semibold text-accent underline-offset-2 hover:underline">
              Return to dashboard
            </a>
          </p>
        </section>
      </main>
    </div>
  )
}
