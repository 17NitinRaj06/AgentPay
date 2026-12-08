import { useState, type FormEvent } from 'react'

import { Badge } from '../components/Badge'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Field } from '../components/Field'
import { MoneyText } from '../components/MoneyText'
import { Page } from '../components/Page'
import { Panel } from '../components/Panel'
import { EmptyState, ErrorState, LoadingState } from '../components/states'
import { TokenRevealDialog } from '../components/TokenRevealDialog'
import { useAgents, type Agent } from '../hooks/useFirestoreData'
import { ownerApi } from '../lib/api'
import { describeApiError } from '../lib/errors'
import { formatTimestamp } from '../lib/format'
import { parseInrToPaise } from '../lib/money'

const inputClass = 'ui-input w-full'

export function AgentsPage() {
  const agents = useAgents()
  const [name, setName] = useState('')
  const [budget, setBudget] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [revealed, setRevealed] = useState<{ token: string; name: string } | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<Agent | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [revokeError, setRevokeError] = useState<string | null>(null)

  const budgetPaise = budget.trim() === '' ? null : parseInrToPaise(budget)
  const budgetError =
    budget.trim() !== '' && (budgetPaise === null || budgetPaise <= 0)
      ? 'Enter a valid INR amount greater than zero, or leave blank.'
      : undefined

  async function create(event: FormEvent) {
    event.preventDefault()
    setCreateError(null)
    if (!name.trim()) {
      setCreateError('Agent name is required.')
      document.getElementById('agent-name')?.focus()
      return
    }
    if (budgetError) {
      document.getElementById('agent-budget')?.focus()
      return
    }
    setCreating(true)
    try {
      const result = await ownerApi.createAgent(name.trim(), budgetPaise)
      setName('')
      setBudget('')
      setRevealed({ token: result.token, name: result.name })
    } catch (error) {
      setCreateError(describeApiError(error))
    } finally {
      setCreating(false)
    }
  }

  async function revoke() {
    if (!revokeTarget) return
    setRevoking(true)
    setRevokeError(null)
    try {
      await ownerApi.revokeAgent(revokeTarget.agent_id)
      setRevokeTarget(null)
    } catch (error) {
      setRevokeError(describeApiError(error))
      setRevokeTarget(null)
    } finally {
      setRevoking(false)
    }
  }

  return (
    <Page title="Agents" description="Issue agent tokens, set per-agent budgets and revoke access.">
      <Panel title="Create agent" description="The token is shown once. Creating an agent requires a recent sign-in.">
        <form onSubmit={(event) => void create(event)} className="flex flex-col gap-4" noValidate>
          <div className="grid gap-4 md:grid-cols-2">
            <Field id="agent-name" label="Agent name">
              {({ id, ...props }) => (
                <input
                  id={id}
                  {...props}
                  className={inputClass}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Claude Desktop"
                />
              )}
            </Field>
            <Field id="agent-budget" label="Daily budget (INR, optional)" error={budgetError} hint="Blank means no per-agent budget.">
              {({ id, ...props }) => (
                <input
                  id={id}
                  {...props}
                  className={inputClass}
                  inputMode="decimal"
                  value={budget}
                  onChange={(event) => setBudget(event.target.value)}
                  placeholder="800"
                />
              )}
            </Field>
          </div>
          {createError ? (
            <p role="alert" className="text-sm text-danger-ink">
              {createError}
            </p>
          ) : null}
          <div>
            <button
              type="submit"
              disabled={creating}
              aria-busy={creating}
              className="ui-btn ui-btn-primary"
            >
              {creating ? 'Creating.' : 'Create agent'}
            </button>
          </div>
        </form>
      </Panel>

      <Panel title="Agent tokens" description="Revoked agents are blocked on their next request.">
        {agents.loading ? <LoadingState label="Loading agents" /> : null}
        {agents.error ? <ErrorState message={agents.error} onRetry={agents.reload} /> : null}
        {!agents.loading && !agents.error && agents.data.length === 0 ? (
          <EmptyState title="No agents" description="Create an agent token to let an MCP client call the vault." />
        ) : null}
        {agents.data.length > 0 ? (
          <div className="overflow-x-auto" role="region" aria-label="Agents" tabIndex={0}>
            <table className="ui-table min-w-[40rem]">
              <caption className="sr-only">Agent tokens</caption>
              <thead>
                <tr>
                  <th scope="col">Agent</th>
                  <th scope="col">Budget</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last used</th>
                  <th scope="col" className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {agents.data.map((agent) => {
                  const revoked = agent.revoked_at !== null && agent.revoked_at !== undefined
                  return (
                    <tr key={agent.agent_id} className="align-top">
                      <td>
                        <span className="block font-semibold">{agent.name}</span>
                        <span className="block font-mono text-xs text-ink-2">{agent.agent_id}</span>
                      </td>
                      <td>
                        {agent.budget_daily_paise === null ? (
                          <span className="text-xs text-ink-2">No limit</span>
                        ) : (
                          <MoneyText paise={agent.budget_daily_paise} size="sm" />
                        )}
                      </td>
                      <td>
                        <Badge label={revoked ? 'Revoked' : 'Active'} variant={revoked ? 'neutral' : 'success'} />
                      </td>
                      <td className="text-xs text-ink-2">{formatTimestamp(agent.last_used_at)}</td>
                      <td className="text-right">
                        <button
                          type="button"
                          disabled={revoked}
                          onClick={() => {
                            setRevokeError(null)
                            setRevokeTarget(agent)
                          }}
                          className="ui-btn ui-btn-sm ui-btn-danger-ghost"
                        >
                          Revoke
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </Panel>

      <TokenRevealDialog
        open={revealed !== null}
        token={revealed?.token ?? ''}
        agentName={revealed?.name ?? ''}
        onClose={() => setRevealed(null)}
      />

      <ConfirmDialog
        open={revokeTarget !== null}
        title="Revoke this agent token?"
        message={
          revokeTarget ? (
            <span>
              <strong>{revokeTarget.name}</strong> will be blocked on its next request. This cannot be undone; create a
              new agent to restore access.
            </span>
          ) : null
        }
        confirmLabel="Revoke token"
        tone="danger"
        busy={revoking}
        onConfirm={() => void revoke()}
        onCancel={() => {
          if (!revoking) setRevokeTarget(null)
        }}
      />
      {revokeError ? (
        <p role="alert" className="text-sm text-danger-ink">
          {revokeError}
        </p>
      ) : null}
    </Page>
  )
}
