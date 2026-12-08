import { useId, useState } from 'react'

import { Badge } from '../components/Badge'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ExpiryCountdown } from '../components/ExpiryCountdown'
import { IntentCompare } from '../components/IntentCompare'
import { MoneyText } from '../components/MoneyText'
import { Page } from '../components/Page'
import { ReasonCodeList } from '../components/ReasonCodeList'
import { EmptyState, ErrorState, LoadingState } from '../components/states'
import { useVault } from '../components/VaultContext'
import { useAgents, usePendingApprovals, type Payment } from '../hooks/useFirestoreData'
import { useNow } from '../hooks/useNow'
import { ownerApi } from '../lib/api'
import { describeApiError } from '../lib/errors'
import { formatPaise, formatTimestamp, toDate } from '../lib/format'
import { paymentStatusLabel, paymentStatusVariant } from '../lib/reason-codes'

type Action = 'approve' | 'reject'

interface Target {
  payment: Payment
  action: Action
}

export function ApprovalsPage() {
  const approvals = usePendingApprovals()
  const agents = useAgents()
  const { overview } = useVault()
  const frozen = overview?.status === 'FROZEN'
  const [target, setTarget] = useState<Target | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionStatus, setActionStatus] = useState<string | null>(null)

  const agentNames = new Map(agents.data.map((agent) => [agent.agent_id, agent.name]))

  async function confirm() {
    if (!target) {
      return
    }
    setBusy(true)
    setActionError(null)
    try {
      const result =
        target.action === 'approve'
          ? await ownerApi.approve(target.payment.payment_id, target.payment.payload_hash)
          : await ownerApi.reject(target.payment.payment_id, target.payment.payload_hash)
      setActionStatus(
        target.action === 'approve'
          ? `Payment approved. Status: ${result.status}.`
          : `Payment rejected. Status: ${result.status}.`,
      )
      setTarget(null)
    } catch (error) {
      setActionError(describeApiError(error))
      setTarget(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page
      title="Approvals"
      description="Payments waiting on your decision. Approving requires a recent sign-in; rejecting does not."
    >
      {actionError ? <ErrorState message={actionError} /> : null}
      {actionStatus ? (
        <p role="status" className="ui-callout ui-callout-success">
          {actionStatus}
        </p>
      ) : null}
      {frozen ? (
        <p className="ui-callout ui-callout-frozen">
          The vault is frozen. You can reject requests, but approvals cannot settle until the vault is unfrozen.
        </p>
      ) : null}

      {approvals.loading ? <LoadingState label="Loading approvals" /> : null}
      {approvals.error ? <ErrorState message={approvals.error} onRetry={approvals.reload} /> : null}
      {!approvals.loading && !approvals.error && approvals.data.length === 0 ? (
        <EmptyState
          title="No pending approvals"
          description="New requests that exceed the auto-approval threshold will appear here."
        />
      ) : null}

      <ul className="flex flex-col gap-4">
        {approvals.data.map((payment) => (
          <li key={payment.payment_id}>
            <ApprovalCard
              payment={payment}
              agentName={agentNames.get(payment.agent_id) ?? payment.agent_id}
              frozen={frozen}
              onApprove={() => setTarget({ payment, action: 'approve' })}
              onReject={() => setTarget({ payment, action: 'reject' })}
            />
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={target !== null}
        title={target?.action === 'approve' ? 'Approve this payment?' : 'Reject this payment?'}
        message={
          target ? (
            <span>
              {target.action === 'approve' ? 'Approve' : 'Reject'}{' '}
              <strong>{formatPaise(target.payment.amount_paise)}</strong> to{' '}
              <span className="break-all font-mono text-xs">{target.payment.payee_vpa}</span>?
              {target.action === 'approve'
                ? ' You may be asked to sign in again.'
                : ' The held amount is released back to the vault.'}
            </span>
          ) : null
        }
        confirmLabel={target?.action === 'approve' ? 'Approve payment' : 'Reject payment'}
        tone={target?.action === 'reject' ? 'danger' : 'default'}
        busy={busy}
        onConfirm={() => void confirm()}
        onCancel={() => {
          if (!busy) {
            setTarget(null)
          }
        }}
      />
    </Page>
  )
}

function ApprovalCard({
  payment,
  agentName,
  frozen,
  onApprove,
  onReject,
}: {
  payment: Payment
  agentName: string
  frozen: boolean
  onApprove: () => void
  onReject: () => void
}) {
  const headingId = useId()
  const now = useNow(1000)
  const expiry = toDate(payment.expires_at)
  const expired = expiry !== null && expiry.getTime() <= now.getTime()
  const approveDisabled = frozen || expired
  const approveHint = frozen
    ? 'Approvals are disabled while the vault is frozen.'
    : expired
      ? 'This request has expired and can no longer be approved.'
      : null

  return (
    <article aria-labelledby={headingId} className="ui-card">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-6 py-5">
        <div className="min-w-0">
          <h2 id={headingId} className="flex flex-wrap items-baseline gap-2 text-md">
            <MoneyText paise={payment.amount_paise} size="lg" />
            <span className="text-sm font-normal text-ink-2">to</span>
            <span className="break-all font-mono text-sm">{payment.payee_vpa}</span>
          </h2>
          <p className="mt-1 text-xs text-ink-2">
            {agentName} <span className="font-mono">({payment.agent_id})</span> · requested{' '}
            {formatTimestamp(payment.created_at)}
          </p>
        </div>
        <Badge label={paymentStatusLabel(payment.status)} variant={paymentStatusVariant(payment.status)} />
      </header>

      <div className="flex flex-col gap-5 p-6">
        <IntentCompare
          instruction={payment.intent.instruction}
          reason={payment.intent.reason}
          amountPaise={payment.amount_paise}
          payeeVpa={payment.payee_vpa}
          category={payment.category}
          note={payment.note}
        />

        <div className="grid gap-5 md:grid-cols-2">
          <section aria-labelledby={`${headingId}-why`}>
            <h3 id={`${headingId}-why`} className="ui-kicker">
              Why this needs you
            </h3>
            <div className="mt-2">
              <ReasonCodeList codes={payment.reason_codes} />
            </div>
          </section>
          <section aria-labelledby={`${headingId}-expiry`}>
            <h3 id={`${headingId}-expiry`} className="ui-kicker">
              Expiry
            </h3>
            <div className="mt-2">
              <ExpiryCountdown expiresAt={payment.expires_at} />
            </div>
          </section>
        </div>

        {approveHint ? (
          <p className={`text-sm ${frozen ? 'text-warning-ink' : 'text-danger-ink'}`}>{approveHint}</p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onReject} className="ui-btn ui-btn-secondary">
            Reject
          </button>
          <button type="button" onClick={onApprove} disabled={approveDisabled} className="ui-btn ui-btn-primary">
            Approve
          </button>
        </div>
      </div>
    </article>
  )
}
