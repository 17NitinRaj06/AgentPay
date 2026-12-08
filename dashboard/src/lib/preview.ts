export const PREVIEW = import.meta.env.DEV && new URLSearchParams(window.location.search).has('preview')

export type PreviewState = 'data' | 'empty' | 'error' | 'loading'

export function previewState(): PreviewState {
  if (!PREVIEW) {
    return 'data'
  }
  const value = new URLSearchParams(window.location.search).get('mock')
  if (value === 'empty' || value === 'error' || value === 'loading') {
    return value
  }
  return 'data'
}

function pathId(path: string, prefix: string): string {
  return decodeURIComponent(path.slice(prefix.length).split('/')[0] ?? 'preview')
}

export function previewApiResponse(path: string, method: string, body: unknown): unknown {
  if (!PREVIEW) {
    return undefined
  }
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  if (method === 'GET' && path === '/owner/audit/verify') {
    return { ok: true }
  }
  if (method === 'POST' && path.startsWith('/owner/approvals/') && path.endsWith('/approve')) {
    return { payment_id: pathId(path, '/owner/approvals/'), status: 'SETTLED', reason_codes: [], utr: 'SIM261207120000PREVIEW', payload_hash: 'preview' }
  }
  if (method === 'POST' && path.startsWith('/owner/approvals/') && path.endsWith('/reject')) {
    return { payment_id: pathId(path, '/owner/approvals/'), status: 'REJECTED', reason_codes: [], payload_hash: 'preview' }
  }
  if (method === 'PUT' && path === '/owner/policy') {
    return { version: 4, policy: payload }
  }
  if (method === 'POST' && path === '/owner/payees') {
    return { vpa: String(payload.vpa ?? ''), display_name: String(payload.display_name ?? ''), category: String(payload.category ?? ''), listed: true }
  }
  if (method === 'DELETE' && path.startsWith('/owner/payees/')) {
    return { deleted: true, vpa: pathId(path, '/owner/payees/') }
  }
  if (method === 'POST' && path === '/owner/agents') {
    return {
      agent_id: 'agt_preview',
      name: String(payload.name ?? 'Preview Agent'),
      budget_daily_paise: typeof payload.budget_daily_paise === 'number' ? payload.budget_daily_paise : null,
      token: 'agt_preview_0123456789abcdef',
    }
  }
  if (method === 'POST' && path.startsWith('/owner/agents/') && path.endsWith('/revoke')) {
    return { agent_id: pathId(path, '/owner/agents/'), revoked: true }
  }
  if (method === 'POST' && path === '/owner/topup') {
    const amount = typeof payload.amount_paise === 'number' ? payload.amount_paise : 50000
    return {
      ref: 'sim_preview',
      amount_paise: amount,
      status: 'PENDING',
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      sim_pay_url: `${window.location.origin}/sim-pay?ref=sim_preview&preview=1`,
      simulated: true,
    }
  }
  if (method === 'GET' && path.startsWith('/sim-pay/')) {
    return {
      ref: pathId(path, '/sim-pay/'),
      amount_paise: 50000,
      status: 'PENDING',
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      utr: null,
      balance_paise: null,
      simulated: true,
    }
  }
  if (method === 'POST' && path.startsWith('/sim-pay/') && path.endsWith('/confirm')) {
    return {
      ref: pathId(path, '/sim-pay/'),
      status: 'CONFIRMED',
      utr: '261207654321',
      balance_paise: 250000,
      simulated: true,
    }
  }
  if (method === 'POST' && path.startsWith('/owner/scenarios/') && path.endsWith('/run')) {
    const scenario = pathId(path, '/owner/scenarios/')
    return {
      scenario,
      result: {
        payment_id: 'pay_preview_run',
        status: 'SETTLED',
        reason_codes: [],
        explain: 'Payment approved by policy.',
        utr: 'SIM261207120000PREVIEW',
        expires_at: null,
      },
      vault: { status: 'ACTIVE', balance_paise: 182000, held_paise: 0, spendable_paise: 182000 },
    }
  }
  if (method === 'POST' && path === '/owner/reset') {
    return { ok: true, reset: true }
  }
  return undefined
}
