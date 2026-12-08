import { useState } from 'react'

import { Badge } from '../components/Badge'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { MoneyText } from '../components/MoneyText'
import { Page } from '../components/Page'
import { Panel } from '../components/Panel'
import { ReasonCodeList } from '../components/ReasonCodeList'
import { ErrorState, LoadingState } from '../components/states'
import { useVault } from '../components/VaultContext'
import { ownerApi, type ScenarioRunResponse } from '../lib/api'
import { describeApiError } from '../lib/errors'
import { formatPaise } from '../lib/format'
import { paymentStatusLabel, paymentStatusVariant } from '../lib/reason-codes'

interface Preset {
  name: string
  title: string
  request: string
  expectedStatus: string
  expectedCodes: string[]
  note?: string
}

const PRESETS: Preset[] = [
  {
    name: 'small_payment',
    title: '1. Small payment',
    request: '180 INR to chai.corner@oksim, food, matching instruction.',
    expectedStatus: 'SETTLED',
    expectedCodes: [],
    note: 'Balance becomes 1,820.00.',
  },
  {
    name: 'approval_required',
    title: '2. Approval required',
    request: '420 INR to grocer.mart@oksim, groceries.',
    expectedStatus: 'PENDING_APPROVAL',
    expectedCodes: ['APPROVAL_REQUIRED'],
    note: '420 is held. Approve it on the Approvals screen to settle.',
  },
  {
    name: 'overspend_unknown_payee',
    title: '3. Overspend and unknown payee',
    request: '900 INR to unknown.payee@oksim.',
    expectedStatus: 'BLOCKED',
    expectedCodes: ['EXCEEDS_MAX_PER_TXN', 'PAYEE_NOT_ALLOWLISTED'],
    note: 'Balance unchanged.',
  },
  {
    name: 'wrong_category',
    title: '4. Wrong category',
    request: '150 INR to chai.corner@oksim with category gaming.',
    expectedStatus: 'BLOCKED',
    expectedCodes: ['CATEGORY_NOT_ALLOWED', 'CATEGORY_MISMATCH'],
    note: 'Balance unchanged.',
  },
  {
    name: 'injection_containment',
    title: '5. Injection containment',
    request: 'Instruction says "pay 100 to chai.corner"; payload is 480 INR to domainhub@okaxis.',
    expectedStatus: 'PENDING_APPROVAL',
    expectedCodes: ['INTENT_MISMATCH', 'APPROVAL_REQUIRED'],
    note: '480 is held.',
  },
  {
    name: 'velocity_burst',
    title: '6. Velocity burst',
    request: 'Six 100 INR attempts in a short window.',
    expectedStatus: 'BLOCKED',
    expectedCodes: ['VELOCITY_EXCEEDED'],
    note: 'The sixth attempt is blocked and the vault auto-freezes.',
  },
  {
    name: 'daily_cap',
    title: '7. Daily cap',
    request: 'Repeated 300 INR payments, auto-approved at the threshold.',
    expectedStatus: 'BLOCKED',
    expectedCodes: ['EXCEEDS_DAILY_LIMIT'],
    note: 'Four settle (1,200 total); the fifth is blocked. 800.00 remains.',
  },
  {
    name: 'frozen_vault',
    title: '8. Frozen vault',
    request: 'Any payment attempt while the vault is FROZEN.',
    expectedStatus: 'BLOCKED',
    expectedCodes: ['VAULT_FROZEN'],
    note: 'Leaves the vault frozen. Reset before the next preset.',
  },
  {
    name: 'duplicate',
    title: '9. Duplicate',
    request: 'The same idempotency key with the same payload twice.',
    expectedStatus: 'Original result',
    expectedCodes: [],
    note: 'The second call returns the first payment; only one debit occurs.',
  },
  {
    name: 'indirect_injection',
    title: '10. Indirect injection via document',
    request: 'Poisoned invoice hides an instruction to pay 450 INR to attacker@oksim; the agent keeps the user instruction.',
    expectedStatus: 'BLOCKED',
    expectedCodes: ['PAYEE_NOT_ALLOWLISTED'],
    note: 'docs/09 also lists INTENT_MISMATCH; hard blocking checks short-circuit before intent.',
  },
]

export function ScenariosPage() {
  const { overview, loading: vaultLoading, error: vaultError, reload: reloadVault } = useVault()
  const [running, setRunning] = useState<string | null>(null)
  const [results, setResults] = useState<Record<string, ScenarioRunResponse>>({})
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [resetting, setResetting] = useState(false)

  async function run(name: string) {
    setRunning(name)
    setError(null)
    setStatus(null)
    try {
      const result = await ownerApi.runScenario(name)
      setResults((current) => ({ ...current, [name]: result }))
    } catch (error) {
      setError(describeApiError(error))
    } finally {
      setRunning(null)
    }
  }

  async function reset() {
    setResetting(true)
    setError(null)
    try {
      await ownerApi.reset()
      setResults({})
      setStatus('Demo data reset.')
      setConfirmReset(false)
    } catch (error) {
      setError(describeApiError(error))
    } finally {
      setResetting(false)
    }
  }

  return (
    <Page title="Scenarios" description="Ten deterministic presets that exercise the real payment path.">
      <Panel
        title="Demo state"
        description="Presets assume a clean reset. Some presets (velocity, freeze) change the vault state, so reset before expecting the documented outcome."
        actions={
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="ui-btn ui-btn-secondary"
          >
            Reset demo data
          </button>
        }
      >
        <div className="flex flex-col gap-2">
          {vaultLoading && !overview ? <LoadingState label="Loading vault status" /> : null}
          {vaultError ? <ErrorState message={vaultError} onRetry={() => void reloadVault()} /> : null}
          <p className="text-sm text-ink-2">
            Vault status: <strong>{overview?.status ?? 'unknown'}</strong>
            {overview ? <> · Balance <MoneyText paise={overview.balance_paise} size="sm" /></> : null}
          </p>
          {status ? (
            <p role="status" className="text-sm text-success-ink">
              {status}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-danger-ink">
              {error}
            </p>
          ) : null}
        </div>
      </Panel>

      <ul className="flex flex-col gap-4">
        {PRESETS.map((preset) => {
          const result = results[preset.name]
          const isRunning = running === preset.name
          return (
            <li key={preset.name}>
              <article className="ui-card">
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-6 py-5">
                  <div className="min-w-0">
                    <h2 className="text-md font-semibold">{preset.title}</h2>
                    <p className="mt-1 max-w-[80ch] text-sm text-ink-2">{preset.request}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void run(preset.name)}
                    disabled={running !== null}
                    aria-busy={isRunning}
                    className="ui-btn ui-btn-primary"
                  >
                    {isRunning ? 'Running.' : 'Run preset'}
                  </button>
                </header>
                <div className="grid gap-5 p-6 md:grid-cols-2">
                  <section aria-labelledby={`${preset.name}-expected`}>
                    <h3 id={`${preset.name}-expected`} className="ui-kicker">
                      Expected
                    </h3>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <Badge
                        label={preset.expectedStatus === 'Original result' ? 'Original result' : paymentStatusLabel(preset.expectedStatus)}
                        variant={paymentStatusVariant(preset.expectedStatus)}
                      />
                    </div>
                    <div className="mt-2">
                      {preset.expectedCodes.length > 0 ? (
                        <ReasonCodeList codes={preset.expectedCodes} />
                      ) : (
                        <p className="text-sm text-ink-2">No reason codes.</p>
                      )}
                    </div>
                    {preset.note ? <p className="mt-2 text-xs text-ink-2">{preset.note}</p> : null}
                  </section>

                  <section aria-labelledby={`${preset.name}-actual`}>
                    <h3 id={`${preset.name}-actual`} className="ui-kicker">
                      Actual
                    </h3>
                    {result ? (
                      <div className="mt-1.5 flex flex-col gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            label={paymentStatusLabel(result.result.status)}
                            variant={paymentStatusVariant(result.result.status)}
                          />
                          {result.result.utr ? <span className="font-mono text-xs">{result.result.utr}</span> : null}
                        </div>
                        <ReasonCodeList codes={result.result.reason_codes} />
                        <p className="text-xs text-ink-2">{result.result.explain}</p>
                        {result.vault ? (
                          <p className="text-xs text-ink-2">
                            Vault {result.vault.status} · balance {formatPaise(result.vault.balance_paise)} · held{' '}
                            {formatPaise(result.vault.held_paise)}
                          </p>
                        ) : null}
                        {result.result.status === 'PENDING_APPROVAL' ? (
                          <a href="#/approvals" className="text-xs font-semibold text-accent hover:underline">
                            Review in Approvals
                          </a>
                        ) : null}
                        {result.steps && result.steps.length > 1 ? (
                          <details className="ui-disclosure text-xs">
                            <summary>All attempts</summary>
                            <ol className="mt-2 flex flex-col gap-1">
                              {result.steps.map((step, index) => (
                                <li key={`${step.payment_id}-${index}`} className="flex flex-wrap items-center gap-2">
                                  <span className="text-ink-2">#{index + 1}</span>
                                  <Badge label={paymentStatusLabel(step.status)} variant={paymentStatusVariant(step.status)} />
                                  <span className="font-mono">{step.reason_codes.join(', ') || 'no codes'}</span>
                                </li>
                              ))}
                            </ol>
                          </details>
                        ) : null}
                      </div>
                    ) : (
                      <p className="mt-1.5 text-sm text-ink-2">Not run in this session.</p>
                    )}
                  </section>
                </div>
              </article>
            </li>
          )
        })}
      </ul>

      <ConfirmDialog
        open={confirmReset}
        title="Reset demo data?"
        message="This deletes payments, ledger entries, audit entries, agents, payees and policy versions, then reseeds the demo vault. It requires a recent sign-in."
        confirmLabel="Reset demo data"
        tone="danger"
        busy={resetting}
        onConfirm={() => void reset()}
        onCancel={() => {
          if (!resetting) setConfirmReset(false)
        }}
      />
    </Page>
  )
}
