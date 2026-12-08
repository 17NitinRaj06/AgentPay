import { useState } from 'react'

import { Badge } from '../components/Badge'
import { Page } from '../components/Page'
import { Panel } from '../components/Panel'
import { EmptyState, ErrorState, LoadingState } from '../components/states'
import { useAuditFeed } from '../hooks/useFirestoreData'
import { ownerApi, type AuditVerifyResponse } from '../lib/api'
import { describeApiError } from '../lib/errors'
import { formatTimestamp } from '../lib/format'
import { auditEventLabel } from '../lib/reason-codes'

function shortHash(value: string): string {
  return value ? `${value.slice(0, 12)}...` : '-'
}

function prettyData(value: string): string {
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
}

export function AuditPage() {
  const audit = useAuditFeed()
  const [verifying, setVerifying] = useState(false)
  const [verifyResult, setVerifyResult] = useState<AuditVerifyResponse | null>(null)
  const [verifyError, setVerifyError] = useState<string | null>(null)

  async function verify() {
    setVerifying(true)
    setVerifyError(null)
    setVerifyResult(null)
    try {
      setVerifyResult(await ownerApi.verifyAudit())
    } catch (error) {
      setVerifyError(describeApiError(error))
    } finally {
      setVerifying(false)
    }
  }

  return (
    <Page title="Audit" description="Hash-chained record of every state change, newest first.">
      <Panel
        title="Chain verification"
        description="Recomputes the HMAC chain and compares it with the recorded head."
        actions={
          <button
            type="button"
            onClick={() => void verify()}
            disabled={verifying}
            aria-busy={verifying}
            className="ui-btn ui-btn-primary"
          >
            {verifying ? 'Verifying.' : 'Verify now'}
          </button>
        }
      >
        <div className="flex flex-col gap-3">
          {verifyResult ? (
            <div role="status" className="flex flex-col gap-2">
              <p className={`text-sm font-semibold ${verifyResult.ok ? 'text-success-ink' : 'text-danger-ink'}`}>
                {verifyResult.ok ? 'Chain verified' : 'Verification failed'}
              </p>
              <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
                <dt className="font-medium text-ink-2">Chain</dt>
                <dd>
                  {verifyResult.ok
                    ? 'Verified from genesis to the latest entry.'
                    : verifyResult.brokenAtSeq !== undefined && verifyResult.brokenAtSeq !== null
                      ? `Broken at entry ${verifyResult.brokenAtSeq}.`
                      : 'Not verified.'}
                </dd>
                <dt className="font-medium text-ink-2">Log cross-check</dt>
                <dd>
                  {verifyResult.logMismatchSeq !== undefined && verifyResult.logMismatchSeq !== null
                    ? `Mismatch at entry ${verifyResult.logMismatchSeq}.`
                    : verifyResult.ok
                      ? 'No mismatch reported by the Core.'
                      : 'Unavailable because the chain did not verify.'}
                </dd>
              </dl>
            </div>
          ) : null}
          {verifyError ? <ErrorState message={verifyError} /> : null}
          {!verifyResult && !verifyError ? (
            <p className="text-sm text-ink-2">Run verification after a scenario or a manual change to confirm the chain.</p>
          ) : null}
        </div>
      </Panel>

      <Panel title="Audit entries" description={`${audit.data.length} loaded, newest first.`}>
        {audit.loading ? <LoadingState label="Loading audit entries" /> : null}
        {audit.error ? <ErrorState message={audit.error} onRetry={audit.reload} /> : null}
        {!audit.loading && !audit.error && audit.data.length === 0 ? (
          <EmptyState title="No audit entries" description="Reset the demo data or run a scenario to create the first entry." />
        ) : null}
        {audit.data.length > 0 ? (
          <ol className="flex flex-col divide-y divide-border">
            {audit.data.map((entry) => (
              <li key={entry.seq} className="py-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="num text-xs font-semibold text-ink-2">#{entry.seq}</span>
                    <Badge label={auditEventLabel(entry.event)} variant="neutral" />
                    <span className="text-xs text-ink-2">{entry.actor}</span>
                  </div>
                  <span className="text-xs text-ink-2">{formatTimestamp(entry.created_at)}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-ink-2">
                  <span>hash {shortHash(entry.hash)}</span>
                  <span>prev {shortHash(entry.prev_hash)}</span>
                </div>
                <details className="ui-disclosure mt-3">
                  <summary>Entry data</summary>
                  <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-recessed p-3 text-xs text-ink">
                    {prettyData(entry.data)}
                  </pre>
                  <dl className="mt-2 grid gap-1 text-xs">
                    <dt className="font-semibold text-ink-2">Full hash</dt>
                    <dd className="break-all font-mono">{entry.hash}</dd>
                    <dt className="font-semibold text-ink-2">Previous hash</dt>
                    <dd className="break-all font-mono">{entry.prev_hash}</dd>
                  </dl>
                </details>
              </li>
            ))}
          </ol>
        ) : null}
      </Panel>
    </Page>
  )
}
