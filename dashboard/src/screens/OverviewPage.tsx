import { Badge } from '../components/Badge'
import { MoneyText } from '../components/MoneyText'
import { Page } from '../components/Page'
import { Panel } from '../components/Panel'
import { EmptyState, ErrorState, LoadingState } from '../components/states'
import { UsageBar } from '../components/UsageBar'
import { useVault } from '../components/VaultContext'
import { usePaymentsFeed } from '../hooks/useFirestoreData'
import { formatPaise, formatTimestamp } from '../lib/format'
import { paymentStatusLabel, paymentStatusVariant } from '../lib/reason-codes'

export function OverviewPage() {
  const { overview, policy, loading, error, reload } = useVault()
  const payments = usePaymentsFeed()
  const recent = payments.data.slice(0, 5)

  return (
    <Page title="Overview" description="Vault balance, daily usage and recent payment activity.">
      {error ? <ErrorState message={error} onRetry={() => void reload()} /> : null}

      {loading && !overview ? <LoadingState label="Loading vault data" /> : null}

      {overview ? (
        <>
          {overview.status === 'FROZEN' ? (
            <p className="ui-callout ui-callout-frozen">
              The vault is frozen. New payment attempts are blocked and pending approvals cannot settle.
            </p>
          ) : null}

          <section aria-label="Vault balances" className="ui-summary">
            <SummaryItem label="Balance" paise={overview.balance_paise} detail="Total simulated funds" />
            <SummaryItem label="Held" paise={overview.held_paise} detail="Reserved for pending approvals" />
            <SummaryItem label="Spendable" paise={overview.spendable_paise} detail="Balance minus held" />
          </section>

          <div className="grid gap-4 lg:grid-cols-3">
            <section className="ui-card p-6 lg:col-span-2" aria-labelledby="overview-usage">
              <h2 id="overview-usage" className="text-md font-semibold">
                Daily usage
              </h2>
              <div className="mt-5">
                <UsageBar
                  label="Spent today"
                  spentPaise={overview.daily_spent_paise}
                  limitPaise={policy?.daily_limit_paise ?? 0}
                  detail={
                    policy
                      ? `${formatPaise(overview.daily_spent_paise)} of ${formatPaise(policy.daily_limit_paise)} limit`
                      : 'Policy limit unavailable'
                  }
                />
              </div>
            </section>

            <section className="ui-card p-6" aria-labelledby="overview-pending">
              <h2 id="overview-pending" className="text-md font-semibold">
                Pending approvals
              </h2>
              <p className="num mt-4 text-xl font-semibold">{overview.pending_count}</p>
              <p className="mt-1 text-xs text-ink-2">
                {overview.pending_count === 1 ? 'Payment waiting on the owner.' : 'Payments waiting on the owner.'}
              </p>
              <a
                href="#/approvals"
                className="mt-4 inline-block text-sm font-semibold text-accent underline-offset-2 hover:underline"
              >
                Review approvals
              </a>
            </section>
          </div>

          <Panel
            title="Recent payments"
            description="The last five payment decisions across all agents."
            actions={
              <a href="#/payments" className="text-sm font-semibold text-accent underline-offset-2 hover:underline">
                View all payments
              </a>
            }
          >
            {payments.loading ? <LoadingState label="Loading recent payments" /> : null}
            {payments.error ? <ErrorState message={payments.error} onRetry={payments.reload} /> : null}
            {!payments.loading && !payments.error && recent.length === 0 ? (
              <EmptyState
                title="No payments yet"
                description="Agent payment attempts will appear here as soon as they are evaluated."
              />
            ) : null}
            {recent.length > 0 ? (
              <div className="overflow-x-auto" role="region" aria-label="Recent payments" tabIndex={0}>
                <table className="ui-table min-w-[34rem]">
                  <caption className="sr-only">Recent payments</caption>
                  <thead>
                    <tr>
                      <th scope="col">Time</th>
                      <th scope="col">Payee</th>
                      <th scope="col" className="text-right">Amount</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((payment) => (
                      <tr key={payment.payment_id}>
                        <td className="text-xs text-ink-2">{formatTimestamp(payment.created_at)}</td>
                        <td className="max-w-[16rem] truncate font-mono text-xs" title={payment.payee_vpa}>
                          {payment.payee_vpa}
                        </td>
                        <td className="num">
                          <MoneyText paise={payment.amount_paise} size="sm" />
                        </td>
                        <td>
                          <Badge
                            label={paymentStatusLabel(payment.status)}
                            variant={paymentStatusVariant(payment.status)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </Panel>
        </>
      ) : null}
    </Page>
  )
}

function SummaryItem({ label, paise, detail }: { label: string; paise: number; detail: string }) {
  return (
    <div className="ui-summary-item">
      <p className="ui-figure-label">{label}</p>
      <p className="ui-figure-value">
        <MoneyText paise={paise} size="lg" />
      </p>
      <p className="ui-figure-note">{detail}</p>
    </div>
  )
}
