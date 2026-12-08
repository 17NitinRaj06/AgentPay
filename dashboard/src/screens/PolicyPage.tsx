import { useEffect, useRef, useState, type FormEvent } from 'react'

import { Badge } from '../components/Badge'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Field } from '../components/Field'
import { MoneyText } from '../components/MoneyText'
import { Page } from '../components/Page'
import { Panel } from '../components/Panel'
import { EmptyState, ErrorState, LoadingState } from '../components/states'
import { useVault } from '../components/VaultContext'
import { usePayees, usePolicyHistory, type Payee } from '../hooks/useFirestoreData'
import { ownerApi } from '../lib/api'
import { describeApiError } from '../lib/errors'
import { formatTimestamp } from '../lib/format'
import { formatInrInput, parseInrToPaise } from '../lib/money'
import { buildPolicyUpdate, type PolicyDraft } from '../lib/policy'

const inputClass = 'ui-input w-full'
const vpaPattern = /^[a-zA-Z0-9._-]{2,40}@[a-zA-Z]{2,20}$/
const categoryPattern = /^[a-z][a-z0-9-]{0,31}$/

interface PolicyFormState {
  maxPerTxn: string
  approvalAbove: string
  dailyLimit: string
  velocityMax: string
  velocityWindow: string
  categories: string
}

const emptyForm: PolicyFormState = {
  maxPerTxn: '',
  approvalAbove: '',
  dailyLimit: '',
  velocityMax: '',
  velocityWindow: '',
  categories: '',
}

function splitCategories(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[,\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  )
}

export function PolicyPage() {
  const history = usePolicyHistory()
  const payees = usePayees()
  const { overview } = useVault()
  const active = history.data[0] ?? null
  const [form, setForm] = useState<PolicyFormState>(emptyForm)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [formStatus, setFormStatus] = useState<string | null>(null)
  const loadedVersion = useRef<number | null>(null)

  useEffect(() => {
    if (active && loadedVersion.current !== active.version) {
      loadedVersion.current = active.version
      setForm({
        maxPerTxn: formatInrInput(active.max_per_txn_paise),
        approvalAbove: formatInrInput(active.approval_above_paise),
        dailyLimit: formatInrInput(active.daily_limit_paise),
        velocityMax: String(active.velocity_max),
        velocityWindow: String(active.velocity_window_s),
        categories: active.allowed_categories.join(', '),
      })
    }
  }, [active])

  const maxPaise = parseInrToPaise(form.maxPerTxn)
  const approvalPaise = parseInrToPaise(form.approvalAbove)
  const dailyPaise = parseInrToPaise(form.dailyLimit)
  const velocityMax = /^\d+$/.test(form.velocityMax) ? Number(form.velocityMax) : null
  const velocityWindow = /^\d+$/.test(form.velocityWindow) ? Number(form.velocityWindow) : null
  const categories = splitCategories(form.categories)
  const invalidCategories = categories.filter((item) => !categoryPattern.test(item))

  const fieldErrors: Record<string, string | undefined> = {
    max:
      maxPaise === null
        ? 'Enter a valid INR amount.'
        : maxPaise <= 0
          ? 'Must be greater than zero.'
          : dailyPaise !== null && maxPaise > dailyPaise
            ? 'Must not exceed the daily limit.'
            : undefined,
    approval:
      approvalPaise === null
        ? 'Enter a valid INR amount.'
        : approvalPaise < 0
          ? 'Cannot be negative.'
          : maxPaise !== null && approvalPaise > maxPaise
            ? 'Must not exceed the max per transaction.'
            : undefined,
    daily:
      dailyPaise === null
        ? 'Enter a valid INR amount.'
        : dailyPaise <= 0
          ? 'Must be greater than zero.'
          : undefined,
    velocityMax:
      velocityMax === null || velocityMax <= 0 ? 'Enter a whole number greater than zero.' : undefined,
    velocityWindow:
      velocityWindow === null || velocityWindow <= 0 ? 'Enter a whole number greater than zero.' : undefined,
    categories:
      categories.length === 0
        ? 'Add at least one category.'
        : invalidCategories.length > 0
          ? `Invalid category: ${invalidCategories[0]}`
          : undefined,
  }
  const hasErrors = Object.values(fieldErrors).some(Boolean)

  const policyDraft: PolicyDraft = {
    maxPerTxnPaise: maxPaise,
    approvalAbovePaise: approvalPaise,
    dailyLimitPaise: dailyPaise,
    velocityMaxAttempts: velocityMax,
    velocityWindowSeconds: velocityWindow,
    categories,
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    setFormError(null)
    setFormStatus(null)
    const firstError = Object.entries(fieldErrors).find(([, message]) => message)?.[0]
    if (firstError) {
      document.getElementById(`policy-${firstError}`)?.focus()
      return
    }
    const payload = buildPolicyUpdate(policyDraft)
    if (!payload) {
      setFormError('Check the policy values and try again.')
      return
    }
    setSaving(true)
    try {
      const result = await ownerApi.updatePolicy(payload)
      setFormStatus(`Saved policy version ${result.version}.`)
    } catch (error) {
      setFormError(describeApiError(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Page title="Policy" description="Limits, categories and velocity rules for every agent token.">
      {overview?.status === 'FROZEN' ? (
        <p className="ui-callout ui-callout-frozen">
          The vault is frozen. Policy changes still save, but payments stay blocked until it is unfrozen.
        </p>
      ) : null}

      <Panel
        title="Active policy"
        description={
          active
            ? `Version ${active.version}, saved ${formatTimestamp(active.created_at)} by ${active.created_by}. Saving creates a new version and requires a recent sign-in.`
            : 'The active policy loads from Firestore.'
        }
      >
        {history.loading ? <LoadingState label="Loading policy" /> : null}
        {history.error ? <ErrorState message={history.error} onRetry={history.reload} /> : null}
        {!history.loading && !history.error && !active ? (
          <EmptyState title="No policy found" description="Seed the demo data or save a policy to create version 1." />
        ) : null}
        {active ? (
          <form onSubmit={(event) => void save(event)} className="flex flex-col gap-4" noValidate>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              <Field id="policy-max" label="Max per transaction (INR)" error={fieldErrors.max} hint="Largest single payment.">
                {({ id, ...props }) => (
                  <input
                    id={id}
                    {...props}
                    className={inputClass}
                    inputMode="decimal"
                    value={form.maxPerTxn}
                    onChange={(event) => setForm((current) => ({ ...current, maxPerTxn: event.target.value }))}
                  />
                )}
              </Field>
              <Field id="policy-approval" label="Approval above (INR)" error={fieldErrors.approval} hint="Payments above this wait for you.">
                {({ id, ...props }) => (
                  <input
                    id={id}
                    {...props}
                    className={inputClass}
                    inputMode="decimal"
                    value={form.approvalAbove}
                    onChange={(event) => setForm((current) => ({ ...current, approvalAbove: event.target.value }))}
                  />
                )}
              </Field>
              <Field id="policy-daily" label="Daily limit (INR)" error={fieldErrors.daily} hint="Total per agent per day.">
                {({ id, ...props }) => (
                  <input
                    id={id}
                    {...props}
                    className={inputClass}
                    inputMode="decimal"
                    value={form.dailyLimit}
                    onChange={(event) => setForm((current) => ({ ...current, dailyLimit: event.target.value }))}
                  />
                )}
              </Field>
              <Field id="policy-velocityMax" label="Velocity max attempts" error={fieldErrors.velocityMax} hint="Attempts allowed in the window.">
                {({ id, ...props }) => (
                  <input
                    id={id}
                    {...props}
                    className={inputClass}
                    inputMode="numeric"
                    value={form.velocityMax}
                    onChange={(event) => setForm((current) => ({ ...current, velocityMax: event.target.value }))}
                  />
                )}
              </Field>
              <Field id="policy-velocityWindow" label="Velocity window (seconds)" error={fieldErrors.velocityWindow} hint="Breaches auto-freeze when enabled.">
                {({ id, ...props }) => (
                  <input
                    id={id}
                    {...props}
                    className={inputClass}
                    inputMode="numeric"
                    value={form.velocityWindow}
                    onChange={(event) => setForm((current) => ({ ...current, velocityWindow: event.target.value }))}
                  />
                )}
              </Field>
              <Field id="policy-categories" label="Allowed categories" error={fieldErrors.categories} hint="Comma separated, lowercase, e.g. food, groceries.">
                {({ id, ...props }) => (
                  <input
                    id={id}
                    {...props}
                    className={inputClass}
                    value={form.categories}
                    onChange={(event) => setForm((current) => ({ ...current, categories: event.target.value }))}
                  />
                )}
              </Field>
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-ink">Payee mode</span>
                <p className="flex h-9 items-center rounded-md border border-border bg-recessed px-2.5 text-sm text-ink-2">
                  Allowlist only
                </p>
                <p className="text-xs text-ink-2">The Core API currently supports allowlist mode only.</p>
              </div>
            </div>

            {formError ? (
              <p role="alert" className="ui-callout ui-callout-danger">
                {formError}
              </p>
            ) : null}
            {formStatus ? (
              <p role="status" className="ui-callout ui-callout-success">
                {formStatus}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={saving}
                aria-busy={saving}
                className="ui-btn ui-btn-primary"
              >
                {saving ? 'Saving.' : 'Save policy'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  if (!active) return
                  setForm({
                    maxPerTxn: formatInrInput(active.max_per_txn_paise),
                    approvalAbove: formatInrInput(active.approval_above_paise),
                    dailyLimit: formatInrInput(active.daily_limit_paise),
                    velocityMax: String(active.velocity_max),
                    velocityWindow: String(active.velocity_window_s),
                    categories: active.allowed_categories.join(', '),
                  })
                  setFormError(null)
                  setFormStatus(null)
                }}
                className="ui-btn ui-btn-secondary"
              >
                Discard changes
              </button>
              {hasErrors ? <p className="text-xs text-ink-2">Fix the highlighted fields before saving.</p> : null}
            </div>
          </form>
        ) : null}
      </Panel>

      <Panel title="Payee registry" description="Only listed payees can receive payments.">
        <div className="flex flex-col gap-5">
          <PayeeForm />

          {payees.loading ? <LoadingState label="Loading payees" /> : null}
          {payees.error ? <ErrorState message={payees.error} onRetry={payees.reload} /> : null}
          {!payees.loading && !payees.error && payees.data.length === 0 ? (
            <EmptyState title="No payees" description="Add a payee before an agent can pay them." />
          ) : null}
          {payees.data.length > 0 ? (
            <div className="overflow-x-auto" role="region" aria-label="Payees" tabIndex={0}>
              <table className="ui-table min-w-[32rem]">
                <caption className="sr-only">Payee registry</caption>
                <thead>
                  <tr>
                    <th scope="col">VPA</th>
                    <th scope="col">Name</th>
                    <th scope="col">Category</th>
                    <th scope="col" className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {payees.data.map((payee) => (
                    <tr key={payee.vpa}>
                      <td className="break-all font-mono text-xs">{payee.vpa}</td>
                      <td>{payee.display_name}</td>
                      <td>{payee.category}</td>
                      <td className="text-right">
                        <DeletePayee payee={payee} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </Panel>

      <Panel title="Version history" description="Newer versions are listed first.">
        {history.loading ? <LoadingState label="Loading policy history" /> : null}
        {history.error ? <ErrorState message={history.error} onRetry={history.reload} /> : null}
        {!history.loading && !history.error && history.data.length === 0 ? (
          <EmptyState title="No versions" description="Saved policy versions appear here." />
        ) : null}
        {history.data.length > 0 ? (
          <ol className="flex flex-col gap-3">
            {history.data.map((version) => (
              <li key={version.version} className="rounded-lg border border-border p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold">Version {version.version}</h3>
                  {version.version === active?.version ? <Badge label="Active" variant="accent" /> : null}
                  <span className="text-xs text-ink-2">
                    {formatTimestamp(version.created_at)} · {version.created_by}
                  </span>
                </div>
                <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2 lg:grid-cols-4">
                  <div><dt className="text-ink-2">Max per txn</dt><dd><MoneyText paise={version.max_per_txn_paise} size="sm" /></dd></div>
                  <div><dt className="text-ink-2">Approval above</dt><dd><MoneyText paise={version.approval_above_paise} size="sm" /></dd></div>
                  <div><dt className="text-ink-2">Daily limit</dt><dd><MoneyText paise={version.daily_limit_paise} size="sm" /></dd></div>
                  <div><dt className="text-ink-2">Velocity</dt><dd className="num">{version.velocity_max} / {version.velocity_window_s}s</dd></div>
                </dl>
                <p className="mt-1 text-xs text-ink-2">Categories: {version.allowed_categories.join(', ') || '-'}</p>
              </li>
            ))}
          </ol>
        ) : null}
      </Panel>
    </Page>
  )
}

function PayeeForm() {
  const [vpa, setVpa] = useState('')
  const [name, setName] = useState('')
  const [category, setCategory] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setStatus(null)
    if (!vpaPattern.test(vpa.trim())) {
      setError('Enter a valid VPA, for example name@bank.')
      return
    }
    if (!name.trim()) {
      setError('Display name is required.')
      return
    }
    if (!categoryPattern.test(category.trim())) {
      setError('Category must be lowercase letters, digits or hyphens.')
      return
    }
    setBusy(true)
    try {
      await ownerApi.addPayee({ vpa: vpa.trim().toLowerCase(), display_name: name.trim(), category: category.trim() })
      setVpa('')
      setName('')
      setCategory('')
      setStatus('Payee saved.')
    } catch (error) {
      setError(describeApiError(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="rounded-lg border border-border p-5" noValidate>
      <h3 className="text-base font-semibold">Add or update a payee</h3>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <Field id="payee-vpa" label="VPA">
          {({ id, ...props }) => (
            <input id={id} {...props} className={inputClass} value={vpa} onChange={(event) => setVpa(event.target.value)} placeholder="name@bank" />
          )}
        </Field>
        <Field id="payee-name" label="Display name">
          {({ id, ...props }) => (
            <input id={id} {...props} className={inputClass} value={name} onChange={(event) => setName(event.target.value)} />
          )}
        </Field>
        <Field id="payee-category" label="Category">
          {({ id, ...props }) => (
            <input id={id} {...props} className={inputClass} value={category} onChange={(event) => setCategory(event.target.value)} placeholder="food" />
          )}
        </Field>
      </div>
      {error ? <p role="alert" className="mt-3 text-sm text-danger-ink">{error}</p> : null}
      {status ? <p role="status" className="mt-3 text-sm text-success-ink">{status}</p> : null}
      <button
        type="submit"
        disabled={busy}
        aria-busy={busy}
        className="ui-btn ui-btn-primary mt-4"
      >
        {busy ? 'Saving.' : 'Save payee'}
      </button>
    </form>
  )
}

function DeletePayee({ payee }: { payee: Payee }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      await ownerApi.deletePayee(payee.vpa)
      setConfirming(false)
    } catch (error) {
      setError(describeApiError(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="ui-btn ui-btn-sm ui-btn-danger-ghost"
      >
        Remove
      </button>
      {error ? <p role="alert" className="mt-1 text-xs text-danger-ink">{error}</p> : null}
      <ConfirmDialog
        open={confirming}
        title="Remove this payee?"
        message={
          <span>
            Agents will no longer be able to pay <span className="break-all font-mono text-xs">{payee.vpa}</span> until it
            is added again.
          </span>
        }
        confirmLabel="Remove payee"
        tone="danger"
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => {
          if (!busy) setConfirming(false)
        }}
      />
    </>
  )
}
