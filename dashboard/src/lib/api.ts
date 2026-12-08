import { PREVIEW, previewApiResponse } from './preview'

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000').replace(/\/+$/, '')

export type TokenProvider = () => Promise<string | null>

let tokenProvider: TokenProvider = async () => null
let reauthenticate: (() => Promise<unknown>) | null = null

export function setApiTokenProvider(provider: TokenProvider): void {
  tokenProvider = provider
}

export function setApiReauthenticate(handler: (() => Promise<unknown>) | null): void {
  reauthenticate = handler
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
  skipReauth?: boolean
}

interface ErrorPayload {
  code: string
  message: string
}

function extractError(payload: unknown, status: number): ErrorPayload {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>
    if (record.error && typeof record.error === 'object') {
      const inner = record.error as Record<string, unknown>
      const code = typeof inner.code === 'string' ? inner.code : 'UNKNOWN'
      const message = typeof inner.message === 'string' ? inner.message : `Request failed (${status})`
      return { code, message }
    }
    if (typeof record.detail === 'object' && record.detail) {
      const detail = record.detail as Record<string, unknown>
      const code = typeof detail.code === 'string' ? detail.code : 'UNKNOWN'
      const message = typeof detail.message === 'string' ? detail.message : `Request failed (${status})`
      return { code, message }
    }
  }
  return { code: 'UNKNOWN', message: `Request failed (${status})` }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) {
    return null
  }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function send(path: string, options: ApiRequestOptions): Promise<Response> {
  const headers = new Headers({ Accept: 'application/json' })
  const token = await tokenProvider()
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json')
  }

  const controller = new AbortController()
  const timeoutMs = options.timeoutMs ?? 15_000
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const abort = () => controller.abort()
  options.signal?.addEventListener('abort', abort)

  try {
    return await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
  }
}

/**
 * Fetch a Core API endpoint with the Firebase ID token attached. On a single
 * REAUTH_REQUIRED response it re-authenticates with Google, refreshes the ID
 * token, and retries the request exactly once.
 */
export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  if (PREVIEW) {
    const mocked = previewApiResponse(path, options.method ?? 'GET', options.body)
    if (mocked !== undefined) {
      return mocked as T
    }
  }

  let response = await send(path, options)

  if (response.status === 401 && !options.skipReauth && reauthenticate) {
    const payload = await readBody(response)
    const error = extractError(payload, response.status)
    if (error.code === 'REAUTH_REQUIRED') {
      await reauthenticate()
      response = await send(path, options)
    }
  }

  const payload = await readBody(response)
  if (!response.ok) {
    const error = extractError(payload, response.status)
    throw new ApiError(response.status, error.code, error.message)
  }
  return payload as T
}

/* Owner route payloads (integer paise). Mirrors docs/06 and core/app/routes/owner.py. */
export interface Overview {
  status: 'ACTIVE' | 'FROZEN'
  balance_paise: number
  held_paise: number
  spendable_paise: number
  daily_spent_paise: number
  pending_count: number
}

export interface PolicySummary {
  max_per_txn_paise: number
  approval_above_paise: number
  daily_limit_paise: number
  allowed_categories: string[]
  payee_mode?: string
  velocity_max?: number
  velocity_window_s?: number
}

export interface PolicyResponse {
  active_version: number
  policy: PolicySummary
  history: Array<Record<string, unknown>>
}

export interface FreezeResponse {
  status: 'ACTIVE' | 'FROZEN'
}

export interface MeResponse {
  uid: string | null
  email: string | null
  owner: true
}

export interface PolicyUpdatePayload {
  max_per_txn_paise: number
  approval_above_paise: number
  daily_limit_paise: number
  allowed_categories: string[]
  payee_mode: 'allowlist_only'
  velocity_max_attempts: number
  velocity_window_seconds: number
}

export interface PolicyMutationResponse {
  version: number
  policy: Record<string, unknown>
}

export interface AgentCreated {
  agent_id: string
  name: string
  budget_daily_paise: number | null
  token: string
}

export interface PayeeRecord {
  vpa: string
  display_name: string
  category: string
  listed: boolean
}

export interface TopUpIntentResponse {
  ref: string
  amount_paise: number
  status: 'PENDING'
  expires_at: string
  sim_pay_url: string
  simulated: true
}

export interface TopUpStatusResponse {
  ref: string
  amount_paise: number
  status: 'PENDING' | 'CONFIRMED' | 'EXPIRED'
  expires_at: string | null
  utr: string | null
  balance_paise: number | null
  simulated: true
}

export interface TopUpConfirmResponse {
  ref: string
  status: 'CONFIRMED'
  utr: string
  balance_paise: number
  simulated: true
}

export interface ScenarioStep {
  payment_id: string
  status: string
  reason_codes: string[]
  explain: string
  utr: string | null
  expires_at: string | null
}

export interface ScenarioRunResponse {
  scenario: string
  result: ScenarioStep
  steps?: ScenarioStep[]
  vault?: {
    status: string
    balance_paise: number
    held_paise: number
    spendable_paise: number
  }
}

export interface AuditVerifyResponse {
  ok: boolean
  brokenAtSeq?: number
  logMismatchSeq?: number
}

export interface ApprovalActionResult {
  payment_id: string
  status: string
  reason_codes: string[]
  explain?: string
  utr?: string | null
  payload_hash?: string
}

export const ownerApi = {
  me: (signal?: AbortSignal) => apiRequest<MeResponse>('/owner/me', { signal }),
  overview: (signal?: AbortSignal) => apiRequest<Overview>('/owner/overview', { signal }),
  policy: (signal?: AbortSignal) => apiRequest<PolicyResponse>('/owner/policy', { signal }),
  freeze: () => apiRequest<FreezeResponse>('/owner/freeze', { method: 'POST' }),
  unfreeze: () => apiRequest<FreezeResponse>('/owner/unfreeze', { method: 'POST' }),
  approve: (paymentId: string, payloadHash: string) =>
    apiRequest<ApprovalActionResult>(`/owner/approvals/${encodeURIComponent(paymentId)}/approve`, {
      method: 'POST',
      body: { payload_hash: payloadHash },
    }),
  reject: (paymentId: string, payloadHash: string) =>
    apiRequest<ApprovalActionResult>(`/owner/approvals/${encodeURIComponent(paymentId)}/reject`, {
      method: 'POST',
      body: { payload_hash: payloadHash },
    }),
  updatePolicy: (payload: PolicyUpdatePayload) =>
    apiRequest<PolicyMutationResponse>('/owner/policy', { method: 'PUT', body: payload }),
  addPayee: (payload: { vpa: string; display_name: string; category: string }) =>
    apiRequest<PayeeRecord>('/owner/payees', { method: 'POST', body: payload }),
  deletePayee: (vpa: string) =>
    apiRequest<{ deleted: boolean; vpa: string }>(`/owner/payees/${encodeURIComponent(vpa)}`, {
      method: 'DELETE',
    }),
  createAgent: (name: string, budgetDailyPaise: number | null) =>
    apiRequest<AgentCreated>('/owner/agents', {
      method: 'POST',
      body: { name, budget_daily_paise: budgetDailyPaise },
    }),
  revokeAgent: (agentId: string) =>
    apiRequest<{ agent_id: string; revoked: boolean }>(`/owner/agents/${encodeURIComponent(agentId)}/revoke`, {
      method: 'POST',
    }),
  topup: (amountPaise: number) =>
    apiRequest<TopUpIntentResponse>('/owner/topup', { method: 'POST', body: { amount_paise: amountPaise } }),
  topupStatus: (ref: string) =>
    apiRequest<TopUpStatusResponse>(`/sim-pay/${encodeURIComponent(ref)}`),
  confirmTopup: (ref: string) =>
    apiRequest<TopUpConfirmResponse>(`/sim-pay/${encodeURIComponent(ref)}/confirm`, { method: 'POST' }),
  verifyAudit: () => apiRequest<AuditVerifyResponse>('/owner/audit/verify'),
  runScenario: (name: string) =>
    apiRequest<ScenarioRunResponse>(`/owner/scenarios/${encodeURIComponent(name)}/run`, {
      method: 'POST',
    }),
  reset: () => apiRequest<{ ok: boolean; reset: boolean }>('/owner/reset', { method: 'POST' }),
}
