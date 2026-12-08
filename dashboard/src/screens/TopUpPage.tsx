import { useState } from 'react'

import { Badge } from '../components/Badge'
import { CopyButton } from '../components/CopyButton'
import { ExpiryCountdown } from '../components/ExpiryCountdown'
import { Field } from '../components/Field'
import { MoneyText } from '../components/MoneyText'
import { Page } from '../components/Page'
import { Panel } from '../components/Panel'
import { QrPanel } from '../components/QrPanel'
import { EmptyState, ErrorState, LoadingState } from '../components/states'
import { useVault } from '../components/VaultContext'
import { useTopUpIntent } from '../hooks/useFirestoreData'
import { useNow } from '../hooks/useNow'
import { ownerApi, type TopUpIntentResponse } from '../lib/api'
import { describeApiError } from '../lib/errors'
import { formatPaise, toDate } from '../lib/format'
import { parseInrToPaise } from '../lib/money'

const CHIPS = [500, 1000, 2000]
const inputClass = 'ui-input w-full'

export function TopUpPage() {
  const { overview, loading, error: vaultError, reload } = useVault()
  const [amount, setAmount] = useState('500')
  const [intent, setIntent] = useState<TopUpIntentResponse | null>(null)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const live = useTopUpIntent(intent?.ref ?? null)
  const liveIntent = live.data

  const amountPaise = parseInrToPaise(amount)
  const amountError =
    amount.trim() === ''
      ? 'Enter an amount.'
      : amountPaise === null
        ? 'Enter a valid INR amount.'
        : amountPaise <= 0
          ? 'Amount must be greater than zero.'
          : amountPaise > 10_000_000
            ? 'Single top-up limit is 1,00,000 INR.'
            : undefined

  async function create() {
    if (amountPaise === null || amountError) {
      document.getElementById('topup-amount')?.focus()
      return
    }
    setCreating(true)
    setError(null)
    try {
      setIntent(await ownerApi.topup(amountPaise))
    } catch (requestError) {
      setError(describeApiError(requestError))
    } finally {
      setCreating(false)
    }
  }

  const shownAmount = intent?.amount_paise ?? liveIntent?.amount_paise ?? amountPaise ?? 0
  const status = liveIntent?.status ?? (intent ? 'PENDING' : null)
  const confirmed = status === 'CONFIRMED'
  const now = useNow(5000)
  const expiryDate = toDate(liveIntent?.expires_at ?? intent?.expires_at)
  const expired =
    status === 'EXPIRED' ||
    (status === 'PENDING' && expiryDate !== null && expiryDate.getTime() <= now.getTime())

  return (
    <Page title="Top-up" description="Add simulated funds to the vault. No real payment rail is used.">
      {loading && !overview ? <LoadingState label="Loading vault balance" /> : null}
      {vaultError ? <ErrorState message={vaultError} onRetry={() => void reload()} /> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Amount" description="Choose a chip or enter a custom INR amount.">
          {intent ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-ink-2">Top-up in progress</p>
              <MoneyText paise={shownAmount} size="lg" />
              <p className="break-all font-mono text-xs text-ink-2">Reference {intent.ref}</p>
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setIntent(null)
                    setError(null)
                  }}
                  className="ui-btn ui-btn-secondary"
                >
                  Start over
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap gap-2">
                {CHIPS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={amount === String(value)}
                    onClick={() => setAmount(String(value))}
                    className="ui-chip"
                  >
                    {formatPaise(value * 100)}
                  </button>
                ))}
              </div>

              <Field id="topup-amount" label="Amount (INR)" error={amountError}>
                {({ id, ...props }) => (
                  <input
                    id={id}
                    {...props}
                    className={inputClass}
                    inputMode="decimal"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                  />
                )}
              </Field>

              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-md bg-recessed p-3.5 text-sm">
                <dt className="text-ink-2">Current balance</dt>
                <dd className="text-right">{overview ? <MoneyText paise={overview.balance_paise} size="sm" /> : '-'}</dd>
              </dl>

              <p className="ui-callout ui-callout-info text-xs">
                Simulated settlement. No real funds. Limits: 1,00,000 INR per top-up and 5,00,000 INR vault balance.
              </p>

              {error ? (
                <p role="alert" className="ui-callout ui-callout-danger">
                  {error}
                </p>
              ) : null}

              <div>
                <button
                  type="button"
                  onClick={() => void create()}
                  disabled={creating || Boolean(amountError)}
                  aria-busy={creating}
                  className="ui-btn ui-btn-primary"
                >
                  {creating ? 'Creating.' : 'Generate payment QR'}
                </button>
              </div>
            </div>
          )}
        </Panel>

        <Panel title="Simulated payment">
          {!intent ? (
            <EmptyState
              title="No payment started"
              description="Generate a QR to open the simulated payment page and confirm the top-up."
            />
          ) : null}

          {intent ? (
            <div className="flex flex-col gap-4">
              {live.loading && !liveIntent ? <LoadingState label="Loading top-up status" /> : null}
              {live.error ? <ErrorState message={live.error} onRetry={live.reload} /> : null}

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-ink-2">Status</span>
                <Badge
                  label={confirmed ? 'Confirmed' : expired ? 'Expired' : 'Waiting for confirmation'}
                  variant={confirmed ? 'success' : expired ? 'neutral' : 'warning'}
                />
              </div>

              {!confirmed && !expired ? (
                <>
                  <QrPanel value={intent.sim_pay_url} label={`Simulated payment page for ${intent.ref}`} />
                  <p className="text-sm text-ink-2">
                    Scan the QR or open the page below, then confirm the simulated payment.
                  </p>
                  <a
                    href={intent.sim_pay_url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-semibold text-accent underline-offset-2 hover:underline"
                  >
                    Open simulated payment page
                  </a>
                  <div>
                    <h3 className="ui-kicker">Expiry</h3>
                    <div className="mt-1">
                      <ExpiryCountdown expiresAt={liveIntent?.expires_at ?? intent.expires_at} />
                    </div>
                  </div>
                </>
              ) : null}

              {confirmed && liveIntent?.utr ? (
                <div role="status" className="ui-callout ui-callout-success p-4">
                  <p className="text-sm font-semibold">Top-up credited.</p>
                  <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                    <dt>UTR</dt>
                    <dd className="break-all font-mono text-xs">{liveIntent.utr}</dd>
                    {liveIntent.balance_paise !== null ? (
                      <>
                        <dt>New balance</dt>
                        <dd className="text-right">
                          <MoneyText paise={liveIntent.balance_paise} size="sm" />
                        </dd>
                      </>
                    ) : null}
                  </dl>
                  <div className="mt-3">
                    <CopyButton value={liveIntent.utr} label="Copy UTR" />
                  </div>
                </div>
              ) : null}

              {expired ? (
                <p className="ui-callout ui-callout-info">
                  This simulated top-up expired. Start over to create a new one.
                </p>
              ) : null}
            </div>
          ) : null}
        </Panel>
      </div>
    </Page>
  )
}
