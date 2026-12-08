import { useState } from 'react'

import { Badge } from '../components/Badge'
import { MoneyText } from '../components/MoneyText'
import { Page } from '../components/Page'
import { ReasonCodeList } from '../components/ReasonCodeList'
import { EmptyState, ErrorState, LoadingState } from '../components/states'
import { Tabs } from '../components/Tabs'
import { useAgents, useLedgerFeed, usePaymentsFeed, type LedgerEntry, type Payment } from '../hooks/useFirestoreData'
import { formatPaise, formatTimestamp, toDate } from '../lib/format'
import {
  ledgerTypeLabel,
  ledgerTypeVariant,
  paymentStatusLabel,
  paymentStatusVariant,
} from '../lib/reason-codes'

const selectClass = 'ui-select'

const STATUS_OPTIONS = [
  ['all', 'All statuses'],
  ['SETTLED', 'Settled'],
  ['PENDING_APPROVAL', 'Pending approval'],
  ['BLOCKED', 'Blocked'],
  ['REJECTED', 'Rejected'],
  ['EXPIRED', 'Expired'],
] as const

const DATE_OPTIONS = [
  ['all', 'All time'],
  ['today', 'Today'],
  ['7d', 'Last 7 days'],
  ['30d', 'Last 30 days'],
] as const

function istKey(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

function inDateRange(value: unknown, range: string): boolean {
  if (range === 'all') {
    return true
  }
  const date = toDate(value)
  if (!date) {
    return false
  }
  if (range === 'today') {
    return istKey(date) === istKey(new Date())
  }
  const days = range === '7d' ? 7 : 30
  return date.getTime() >= Date.now() - days * 24 * 60 * 60 * 1000
}

export function PaymentsPage() {
  const payments = usePaymentsFeed()
  const ledger = useLedgerFeed()
  const agents = useAgents()
  const [status, setStatus] = useState('all')
  const [agent, setAgent] = useState('all')
  const [dateRange, setDateRange] = useState('all')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())

  const agentNames = new Map(agents.data.map((item) => [item.agent_id, item.name]))
  const agentOptions = Array.from(
    new Map([
      ...agents.data.map((item) => [item.agent_id, item.name] as const),
      ...payments.data.map((item) => [item.agent_id, agentNames.get(item.agent_id) ?? item.agent_id] as const),
    ]),
  )
  const filtered = payments.data.filter((payment) => {
    if (status !== 'all' && payment.status !== status) return false
    if (agent !== 'all' && payment.agent_id !== agent) return false
    return inDateRange(payment.created_at, dateRange)
  })
  const filtersActive = status !== 'all' || agent !== 'all' || dateRange !== 'all'

  function toggle(paymentId: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(paymentId)) next.delete(paymentId)
      else next.add(paymentId)
      return next
    })
  }

  return (
    <Page title="Payments and ledger" description="Every payment decision and the append-only money ledger.">
      <Tabs
        label="Payments and ledger views"
        items={[
          {
            id: 'payments',
            label: 'Payments',
            content: (
              <div className="flex flex-col gap-4">
                <div className="ui-card flex flex-wrap items-end gap-4 p-5">
                  <div className="flex flex-col gap-2">
                    <label htmlFor="payment-status" className="text-sm font-medium text-ink-2">
                      Status
                    </label>
                    <select
                      id="payment-status"
                      value={status}
                      onChange={(event) => setStatus(event.target.value)}
                      className={selectClass}
                    >
                      {STATUS_OPTIONS.map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-2">
                    <label htmlFor="payment-agent" className="text-sm font-medium text-ink-2">
                      Agent
                    </label>
                    <select
                      id="payment-agent"
                      value={agent}
                      onChange={(event) => setAgent(event.target.value)}
                      className={selectClass}
                    >
                      <option value="all">All agents</option>
                      {agentOptions.map(([id, name]) => (
                        <option key={id} value={id}>{name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-2">
                    <label htmlFor="payment-date" className="text-sm font-medium text-ink-2">
                      Date
                    </label>
                    <select
                      id="payment-date"
                      value={dateRange}
                      onChange={(event) => setDateRange(event.target.value)}
                      className={selectClass}
                    >
                      {DATE_OPTIONS.map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </div>
                  {filtersActive ? (
                    <button
                      type="button"
                      onClick={() => {
                        setStatus('all')
                        setAgent('all')
                        setDateRange('all')
                      }}
                      className="ui-btn ui-btn-sm ui-btn-accent-ghost"
                    >
                      Clear filters
                    </button>
                  ) : null}
                  <p className="ml-auto text-xs text-ink-2" role="status">
                    Showing {filtered.length} of {payments.data.length} loaded
                  </p>
                </div>

                {payments.loading ? <LoadingState label="Loading payments" /> : null}
                {payments.error ? <ErrorState message={payments.error} onRetry={payments.reload} /> : null}
                {!payments.loading && !payments.error && payments.data.length === 0 ? (
                  <EmptyState title="No payments yet" description="Payment attempts appear here after an agent calls the vault." />
                ) : null}
                {!payments.loading && !payments.error && payments.data.length > 0 && filtered.length === 0 ? (
                  <EmptyState title="No matching payments" description="Change or clear the filters to see more results." />
                ) : null}

                {filtered.length > 0 ? (
                  <div className="ui-card min-w-0 overflow-x-auto" style={{ contain: 'layout' }} role="region" aria-label="Payments" tabIndex={0}>
                    <table className="ui-table min-w-[44rem]">
                      <caption className="sr-only">Payment history</caption>
                      <thead>
                        <tr>
                          <th scope="col">Time</th>
                          <th scope="col">Payee</th>
                          <th scope="col">Agent</th>
                          <th scope="col" className="text-right">Amount</th>
                          <th scope="col">Status</th>
                          <th scope="col" className="text-right">Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filtered.map((payment) => {
                          const isOpen = expanded.has(payment.payment_id)
                          const detailId = `payment-detail-${payment.payment_id}`
                          return (
                            <PaymentRows
                              key={payment.payment_id}
                              payment={payment}
                              agentName={agentNames.get(payment.agent_id) ?? payment.agent_id}
                              open={isOpen}
                              detailId={detailId}
                              onToggle={() => toggle(payment.payment_id)}
                            />
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            ),
          },
          {
            id: 'ledger',
            label: 'Ledger',
            content: (
              <div className="flex flex-col gap-4">
                {ledger.loading ? <LoadingState label="Loading ledger" /> : null}
                {ledger.error ? <ErrorState message={ledger.error} onRetry={ledger.reload} /> : null}
                {!ledger.loading && !ledger.error && ledger.data.length === 0 ? (
                  <EmptyState title="No ledger entries" description="Top-ups, holds, releases and debits appear here." />
                ) : null}
                {ledger.data.length > 0 ? (
                  <div className="ui-card min-w-0 overflow-x-auto" style={{ contain: 'layout' }} role="region" aria-label="Ledger" tabIndex={0}>
                    <table className="ui-table min-w-[48rem]">
                      <caption className="sr-only">Append-only ledger</caption>
                      <thead>
                        <tr>
                          <th scope="col">Seq</th>
                          <th scope="col">Time</th>
                          <th scope="col">Type</th>
                          <th scope="col" className="text-right">Amount</th>
                          <th scope="col" className="text-right">Balance / held</th>
                          <th scope="col">Reference</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ledger.data.map((entry) => (
                          <LedgerRow key={`${entry.seq}-${entry.type}`} entry={entry} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            ),
          },
        ]}
      />
    </Page>
  )
}

function PaymentRows({
  payment,
  agentName,
  open,
  detailId,
  onToggle,
}: {
  payment: Payment
  agentName: string
  open: boolean
  detailId: string
  onToggle: () => void
}) {
  return (
    <>
      <tr className="align-top">
        <td className="text-xs text-ink-2">{formatTimestamp(payment.created_at)}</td>
        <td className="max-w-[14rem] truncate font-mono text-xs" title={payment.payee_vpa}>
          {payment.payee_vpa}
        </td>
        <td className="text-xs">{agentName}</td>
        <td className="num">
          <MoneyText paise={payment.amount_paise} size="sm" />
        </td>
        <td>
          <Badge label={paymentStatusLabel(payment.status)} variant={paymentStatusVariant(payment.status)} />
        </td>
        <td className="text-right">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailId}
            onClick={onToggle}
            className="ui-btn ui-btn-sm ui-btn-accent-ghost"
          >
            {open ? 'Hide' : 'Details'}
            <span className="sr-only"> for {payment.payment_id}</span>
          </button>
        </td>
      </tr>
      {open ? (
        <tr id={detailId} className="bg-recessed/40">
          <td colSpan={6} className="!py-5">
            <div className="grid gap-5 md:grid-cols-2">
              <div>
                <h3 className="ui-kicker">Intent</h3>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm">{payment.intent.instruction || '-'}</p>
                <p className="mt-1 text-xs text-ink-2">{payment.intent.reason || 'No agent reason.'}</p>
              </div>
              <div>
                <h3 className="ui-kicker">Reason codes</h3>
                <div className="mt-1">
                  <ReasonCodeList codes={payment.reason_codes} />
                </div>
              </div>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <dt className="text-ink-2">Category</dt><dd>{payment.category}</dd>
                <dt className="text-ink-2">Note</dt><dd className="break-words">{payment.note || '-'}</dd>
                <dt className="text-ink-2">Policy version</dt><dd className="num">{payment.policy_version}</dd>
              </dl>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <dt className="text-ink-2">UTR</dt><dd className="break-all font-mono text-xs">{payment.utr ?? '-'}</dd>
                <dt className="text-ink-2">Payment ID</dt><dd className="break-all font-mono text-xs">{payment.payment_id}</dd>
                <dt className="text-ink-2">Decided</dt><dd className="text-xs">{formatTimestamp(payment.decided_at)}</dd>
              </dl>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}

function LedgerRow({ entry }: { entry: LedgerEntry }) {
  return (
    <tr className="align-top">
      <td className="num text-xs">{entry.seq}</td>
      <td className="text-xs text-ink-2">{formatTimestamp(entry.created_at)}</td>
      <td>
        <Badge label={ledgerTypeLabel(entry.type)} variant={ledgerTypeVariant(entry.type)} />
      </td>
      <td className="num">
        <MoneyText paise={entry.amount_paise} size="sm" />
      </td>
      <td className="text-right text-xs">
        <span className="num block">{formatPaise(entry.balance_after_paise)}</span>
        <span className="num block text-ink-2">held {formatPaise(entry.held_after_paise)}</span>
      </td>
      <td className="max-w-[16rem] text-xs">
        {entry.payment_id ? <span className="block truncate font-mono" title={entry.payment_id}>{entry.payment_id}</span> : null}
        {entry.utr ? <span className="block truncate font-mono text-ink-2" title={entry.utr}>{entry.utr}</span> : null}
        {!entry.payment_id && !entry.utr ? '-' : null}
      </td>
    </tr>
  )
}
