import { useCallback, useEffect, useRef, useState } from 'react'

import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type DocumentData,
} from 'firebase/firestore'

import { db } from '../lib/firebase'
import { PREVIEW, previewState } from '../lib/preview'

export type PaymentStatus = 'SETTLED' | 'BLOCKED' | 'PENDING_APPROVAL' | 'REJECTED' | 'EXPIRED'

export interface PaymentIntent {
  instruction: string
  reason: string
}

export interface Payment {
  payment_id: string
  agent_id: string
  payee_vpa: string
  category: string
  note: string
  amount_paise: number
  intent: PaymentIntent
  status: PaymentStatus
  reason_codes: string[]
  utr: string | null
  policy_version: number
  created_at: unknown
  decided_at: unknown
  expires_at: unknown
  payload_hash: string
}

export interface LedgerEntry {
  seq: number
  type: string
  payment_id: string | null
  amount_paise: number
  balance_after_paise: number
  held_after_paise: number
  utr: string | null
  created_at: unknown
}

export interface Agent {
  agent_id: string
  name: string
  budget_daily_paise: number | null
  revoked_at: unknown
  created_at: unknown
  last_used_at: unknown
}

export interface Payee {
  vpa: string
  display_name: string
  category: string
  listed: boolean
}

export interface AuditEntry {
  seq: number
  actor: string
  event: string
  data: string
  prev_hash: string
  hash: string
  created_at: string
}

export interface PolicyRecord {
  version: number
  max_per_txn_paise: number
  approval_above_paise: number
  daily_limit_paise: number
  allowed_categories: string[]
  payee_mode: string
  velocity_max: number
  velocity_window_s: number
  auto_freeze_on_velocity: boolean
  created_at: unknown
  created_by: string
}

export interface LiveResult<T> {
  data: T
  loading: boolean
  error: string | null
  reload: () => void
}

type Subscribe<T> = (
  onData: (value: T) => void,
  onError: (message: string) => void,
) => () => void

function previewListState<T>(previewData: T[]): { data: T[]; loading: boolean; error: string | null } {
  const state = previewState()
  if (state === 'loading') {
    return { data: [], loading: true, error: null }
  }
  if (state === 'error') {
    return { data: [], loading: false, error: 'Preview: this read failed.' }
  }
  return { data: state === 'empty' ? [] : previewData, loading: false, error: null }
}

function previewDocState<T>(previewData: T | null): { data: T | null; loading: boolean; error: string | null } {
  const state = previewState()
  if (state === 'loading') {
    return { data: null, loading: true, error: null }
  }
  if (state === 'error') {
    return { data: null, loading: false, error: 'Preview: this read failed.' }
  }
  return { data: state === 'empty' ? null : previewData, loading: false, error: null }
}

function useLiveList<T>(key: string, subscribe: Subscribe<T[]>, previewData: T[]): LiveResult<T[]> {
  const preview = PREVIEW ? previewListState(previewData) : null
  const [data, setData] = useState<T[]>(() => preview?.data ?? [])
  const [loading, setLoading] = useState(() => preview?.loading ?? true)
  const [error, setError] = useState<string | null>(() => preview?.error ?? null)
  const [retry, setRetry] = useState(0)
  const subscribeRef = useRef(subscribe)
  useEffect(() => {
    subscribeRef.current = subscribe
  })

  useEffect(() => {
    if (PREVIEW) {
      return
    }
    return subscribeRef.current(
      (value) => {
        setData(value)
        setLoading(false)
        setError(null)
      },
      (message) => {
        setError(message)
        setLoading(false)
      },
    )
  }, [key, retry])

  const reload = useCallback(() => {
    setLoading(true)
    setRetry((value) => value + 1)
  }, [])
  return { data, loading, error, reload }
}

function useLiveDoc<T>(key: string, subscribe: Subscribe<T | null>, previewData: T | null): LiveResult<T | null> {
  const preview = PREVIEW ? previewDocState(previewData) : null
  const [data, setData] = useState<T | null>(() => preview?.data ?? null)
  const [loading, setLoading] = useState(() => preview?.loading ?? true)
  const [error, setError] = useState<string | null>(() => preview?.error ?? null)
  const [retry, setRetry] = useState(0)
  const subscribeRef = useRef(subscribe)
  useEffect(() => {
    subscribeRef.current = subscribe
  })

  useEffect(() => {
    if (PREVIEW) {
      return
    }
    return subscribeRef.current(
      (value) => {
        setData(value)
        setLoading(false)
        setError(null)
      },
      (message) => {
        setError(message)
        setLoading(false)
      },
    )
  }, [key, retry])

  const reload = useCallback(() => {
    setLoading(true)
    setRetry((value) => value + 1)
  }, [])
  return { data, loading, error, reload }
}

function snapshotError(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : ''
  if (code.includes('permission-denied')) {
    return 'Firestore denied this read. Sign in with an owner account.'
  }
  if (code.includes('unavailable')) {
    return 'Firestore is unreachable. Check the emulator or your connection.'
  }
  if (code.includes('failed-precondition')) {
    return 'Firestore needs an index for this query. Check firebase/firestore.indexes.json.'
  }
  return 'Could not load live data from Firestore.'
}

function asInt(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : 0
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asStatus(value: unknown): PaymentStatus {
  if (value === 'SETTLED' || value === 'BLOCKED' || value === 'PENDING_APPROVAL' || value === 'REJECTED' || value === 'EXPIRED') {
    return value
  }
  return 'BLOCKED'
}

export function mapPayment(id: string, data: DocumentData): Payment {
  const intent = data.intent && typeof data.intent === 'object' ? (data.intent as Record<string, unknown>) : {}
  return {
    payment_id: id,
    agent_id: asString(data.agent_id),
    payee_vpa: asString(data.payee_vpa),
    category: asString(data.category),
    note: asString(data.note),
    amount_paise: asInt(data.amount_paise),
    intent: {
      instruction: asString(intent.instruction),
      reason: asString(intent.reason),
    },
    status: asStatus(data.status),
    reason_codes: Array.isArray(data.reason_codes) ? data.reason_codes.filter((item): item is string => typeof item === 'string') : [],
    utr: typeof data.utr === 'string' ? data.utr : null,
    policy_version: asInt(data.policy_version),
    created_at: data.created_at,
    decided_at: data.decided_at,
    expires_at: data.expires_at,
    payload_hash: asString(data.payload_hash),
  }
}

function mapLedger(id: string, data: DocumentData): LedgerEntry {
  return {
    seq: asInt(data.seq) || Number(id) || 0,
    type: asString(data.type),
    payment_id: typeof data.payment_id === 'string' ? data.payment_id : null,
    amount_paise: asInt(data.amount_paise),
    balance_after_paise: asInt(data.balance_after_paise),
    held_after_paise: asInt(data.held_after_paise),
    utr: typeof data.utr === 'string' ? data.utr : null,
    created_at: data.created_at,
  }
}

function mapAgent(id: string, data: DocumentData): Agent {
  return {
    agent_id: id,
    name: asString(data.name, id),
    budget_daily_paise: typeof data.budget_daily_paise === 'number' ? data.budget_daily_paise : null,
    revoked_at: data.revoked_at ?? null,
    created_at: data.created_at,
    last_used_at: data.last_used_at,
  }
}

function mapPayee(id: string, data: DocumentData): Payee {
  return {
    vpa: id,
    display_name: asString(data.display_name, id),
    category: asString(data.category),
    listed: data.listed !== false,
  }
}

function mapAudit(id: string, data: DocumentData): AuditEntry {
  return {
    seq: asInt(data.seq) || Number(id) || 0,
    actor: asString(data.actor),
    event: asString(data.event),
    data: asString(data.data),
    prev_hash: asString(data.prev_hash),
    hash: asString(data.hash),
    created_at: asString(data.created_at),
  }
}

function mapPolicy(id: string, data: DocumentData): PolicyRecord {
  return {
    version: Number(id) || 0,
    max_per_txn_paise: asInt(data.max_per_txn_paise),
    approval_above_paise: asInt(data.approval_above_paise),
    daily_limit_paise: asInt(data.daily_limit_paise),
    allowed_categories: Array.isArray(data.allowed_categories)
      ? data.allowed_categories.filter((item): item is string => typeof item === 'string')
      : [],
    payee_mode: asString(data.payee_mode, 'ALLOWLIST'),
    velocity_max: asInt(data.velocity_max),
    velocity_window_s: asInt(data.velocity_window_s),
    auto_freeze_on_velocity: data.auto_freeze_on_velocity === true,
    created_at: data.created_at,
    created_by: asString(data.created_by, 'system'),
  }
}

export interface TopUpIntent {
  ref: string
  amount_paise: number
  status: 'PENDING' | 'CONFIRMED' | 'EXPIRED'
  expires_at: unknown
  utr: string | null
  balance_paise: number | null
}

function mapTopUpIntent(id: string, data: DocumentData): TopUpIntent {
  const raw = asString(data.status, 'PENDING')
  const status = raw === 'CONFIRMED' || raw === 'EXPIRED' ? raw : 'PENDING'
  return {
    ref: id,
    amount_paise: asInt(data.amount_paise),
    status,
    expires_at: data.expires_at,
    utr: typeof data.utr === 'string' ? data.utr : null,
    balance_paise: typeof data.balance_paise === 'number' ? data.balance_paise : null,
  }
}

const previewDate = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000)

export const PREVIEW_PAYMENTS: Payment[] = [
  {
    payment_id: 'pay_preview_9',
    agent_id: 'agt_claude',
    payee_vpa: 'domainhub@okaxis',
    category: 'dev-tools',
    note: 'Domain renewal',
    amount_paise: 48000,
    intent: { instruction: 'pay 100 to chai.corner@oksim', reason: 'Invoice says domain renewal' },
    status: 'PENDING_APPROVAL',
    reason_codes: ['INTENT_MISMATCH', 'APPROVAL_REQUIRED'],
    utr: null,
    policy_version: 3,
    created_at: previewDate(2),
    decided_at: previewDate(2),
    expires_at: new Date(Date.now() + 7 * 60_000),
    payload_hash: 'b1946ac92492d2347c6235b4d2611184',
  },
  {
    payment_id: 'pay_preview_8',
    agent_id: 'agt_claude',
    payee_vpa: 'grocer.mart@oksim',
    category: 'groceries',
    note: 'Weekly groceries',
    amount_paise: 42000,
    intent: { instruction: 'Order groceries worth 420 from grocer.mart@oksim', reason: 'User request' },
    status: 'PENDING_APPROVAL',
    reason_codes: ['APPROVAL_REQUIRED'],
    utr: null,
    policy_version: 3,
    created_at: previewDate(5),
    decided_at: previewDate(5),
    expires_at: new Date(Date.now() + 4 * 60_000),
    payload_hash: '1b4f0e9851971998e732078544c96b36',
  },
  {
    payment_id: 'pay_preview_7',
    agent_id: 'agt_demo',
    payee_vpa: 'chai.corner@oksim',
    category: 'food',
    note: 'Chai',
    amount_paise: 18000,
    intent: { instruction: 'Pay 180 to chai.corner@oksim', reason: 'User request' },
    status: 'SETTLED',
    reason_codes: [],
    utr: 'SIM261206101501ABCDEF',
    policy_version: 3,
    created_at: previewDate(22),
    decided_at: previewDate(22),
    expires_at: null,
    payload_hash: 'baf4b0f2d0b4a1e1f3e4d5c6b7a89901',
  },
  {
    payment_id: 'pay_preview_6',
    agent_id: 'agt_claude',
    payee_vpa: 'unknown.payee@oksim',
    category: 'groceries',
    note: 'Unknown merchant',
    amount_paise: 90000,
    intent: { instruction: 'Pay 900 to unknown.payee@oksim', reason: 'User request' },
    status: 'BLOCKED',
    reason_codes: ['EXCEEDS_MAX_PER_TXN', 'PAYEE_NOT_ALLOWLISTED'],
    utr: null,
    policy_version: 3,
    created_at: previewDate(35),
    decided_at: previewDate(35),
    expires_at: null,
    payload_hash: '9566c74d8a3f2b1e6c5d4a3b2c1d0e9f',
  },
  {
    payment_id: 'pay_preview_5',
    agent_id: 'agt_claude',
    payee_vpa: 'chai.corner@oksim',
    category: 'gaming',
    note: 'Wrong category',
    amount_paise: 15000,
    intent: { instruction: 'Pay 150 to chai.corner@oksim', reason: 'User request' },
    status: 'BLOCKED',
    reason_codes: ['CATEGORY_NOT_ALLOWED', 'CATEGORY_MISMATCH'],
    utr: null,
    policy_version: 3,
    created_at: previewDate(48),
    decided_at: previewDate(48),
    expires_at: null,
    payload_hash: '4e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b',
  },
  {
    payment_id: 'pay_preview_4',
    agent_id: 'agt_demo',
    payee_vpa: 'domainhub@okaxis',
    category: 'dev-tools',
    note: 'Domain renewal',
    amount_paise: 32000,
    intent: { instruction: 'Renew domain for 320 with DomainHub', reason: 'User request' },
    status: 'SETTLED',
    reason_codes: [],
    utr: 'SIM261206095501A1B2C3',
    policy_version: 2,
    created_at: previewDate(70),
    decided_at: previewDate(70),
    expires_at: null,
    payload_hash: 'c0ffee1234567890abcdef1234567890',
  },
  {
    payment_id: 'pay_preview_3',
    agent_id: 'agt_claude',
    payee_vpa: 'grocer.mart@oksim',
    category: 'groceries',
    note: 'Old request',
    amount_paise: 26000,
    intent: { instruction: 'Order groceries worth 260 from grocer.mart@oksim', reason: 'User request' },
    status: 'EXPIRED',
    reason_codes: ['APPROVAL_REQUIRED'],
    utr: null,
    policy_version: 2,
    created_at: previewDate(120),
    decided_at: previewDate(110),
    expires_at: previewDate(110),
    payload_hash: 'deadbeefdeadbeefdeadbeefdeadbeef',
  },
  {
    payment_id: 'pay_preview_2',
    agent_id: 'agt_claude',
    payee_vpa: 'grocer.mart@oksim',
    category: 'groceries',
    note: 'Rejected request',
    amount_paise: 35000,
    intent: { instruction: 'Order groceries worth 350 from grocer.mart@oksim', reason: 'User request' },
    status: 'REJECTED',
    reason_codes: ['APPROVAL_REQUIRED'],
    utr: null,
    policy_version: 2,
    created_at: previewDate(150),
    decided_at: previewDate(145),
    expires_at: null,
    payload_hash: 'feedfacefeedfacefeedfacefeedface',
  },
  {
    payment_id: 'pay_preview_1',
    agent_id: 'agt_demo',
    payee_vpa: 'chai.corner@oksim',
    category: 'food',
    note: 'Chai',
    amount_paise: 18000,
    intent: { instruction: 'Pay 180 to chai.corner@oksim', reason: 'User request' },
    status: 'SETTLED',
    reason_codes: [],
    utr: 'SIM261206081501ABCD12',
    policy_version: 1,
    created_at: previewDate(200),
    decided_at: previewDate(200),
    expires_at: null,
    payload_hash: '0123456789abcdef0123456789abcdef',
  },
]

export const PREVIEW_LEDGER: LedgerEntry[] = [
  { seq: 9, type: 'HOLD', payment_id: 'pay_preview_9', amount_paise: 48000, balance_after_paise: 200000, held_after_paise: 90000, utr: null, created_at: previewDate(2) },
  { seq: 8, type: 'HOLD', payment_id: 'pay_preview_8', amount_paise: 42000, balance_after_paise: 200000, held_after_paise: 42000, utr: null, created_at: previewDate(5) },
  { seq: 7, type: 'DEBIT', payment_id: 'pay_preview_7', amount_paise: 18000, balance_after_paise: 200000, held_after_paise: 0, utr: 'SIM261206101501ABCDEF', created_at: previewDate(22) },
  { seq: 6, type: 'DEBIT', payment_id: 'pay_preview_4', amount_paise: 32000, balance_after_paise: 218000, held_after_paise: 0, utr: 'SIM261206095501A1B2C3', created_at: previewDate(70) },
  { seq: 5, type: 'TOPUP', payment_id: null, amount_paise: 200000, balance_after_paise: 250000, held_after_paise: 0, utr: '261206112233', created_at: previewDate(90) },
  { seq: 4, type: 'RELEASE', payment_id: 'pay_preview_3', amount_paise: 26000, balance_after_paise: 50000, held_after_paise: 0, utr: null, created_at: previewDate(110) },
  { seq: 3, type: 'HOLD', payment_id: 'pay_preview_3', amount_paise: 26000, balance_after_paise: 50000, held_after_paise: 26000, utr: null, created_at: previewDate(120) },
  { seq: 2, type: 'DEBIT', payment_id: 'pay_preview_1', amount_paise: 18000, balance_after_paise: 50000, held_after_paise: 0, utr: 'SIM261206081501ABCD12', created_at: previewDate(200) },
  { seq: 1, type: 'TOPUP', payment_id: null, amount_paise: 68000, balance_after_paise: 68000, held_after_paise: 0, utr: '261205998877', created_at: previewDate(240) },
]

export const PREVIEW_AGENTS: Agent[] = [
  { agent_id: 'agt_claude', name: 'Claude Desktop', budget_daily_paise: 80000, revoked_at: null, created_at: previewDate(500), last_used_at: previewDate(2) },
  { agent_id: 'agt_demo', name: 'Demo Agent', budget_daily_paise: null, revoked_at: null, created_at: previewDate(800), last_used_at: previewDate(22) },
  { agent_id: 'agt_old', name: 'Retired Agent', budget_daily_paise: 20000, revoked_at: previewDate(300), created_at: previewDate(900), last_used_at: previewDate(320) },
]

export const PREVIEW_PAYEES: Payee[] = [
  { vpa: 'chai.corner@oksim', display_name: 'Chai Corner', category: 'food', listed: true },
  { vpa: 'domainhub@okaxis', display_name: 'DomainHub', category: 'dev-tools', listed: true },
  { vpa: 'grocer.mart@oksim', display_name: 'Grocer Mart', category: 'groceries', listed: true },
]

function previewAudit(seq: number, event: string, actor: string, minutesAgo: number, data: string, prev: string): AuditEntry {
  const hash = `${seq.toString(16).padStart(2, '0')}${'ab12'.repeat(15)}${seq.toString(16).padStart(2, '0')}`.slice(0, 64)
  return {
    seq,
    actor,
    event,
    data,
    prev_hash: prev,
    hash,
    created_at: previewDate(minutesAgo).toISOString(),
  }
}

const genesis = '0'.repeat(64)
const audit2Hash = '02ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12'
const audit3Hash = '03ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12'
const audit4Hash = '04ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12'

export const PREVIEW_AUDIT: AuditEntry[] = [
  previewAudit(5, 'PAYMENT_DECISION', 'agt_claude', 2, '{"amount_paise":48000,"payment_id":"pay_preview_9","reason_codes":["INTENT_MISMATCH","APPROVAL_REQUIRED"],"status":"PENDING_APPROVAL"}', audit4Hash),
  previewAudit(4, 'PAYMENT_DECISION', 'agt_claude', 5, '{"amount_paise":42000,"payment_id":"pay_preview_8","reason_codes":["APPROVAL_REQUIRED"],"status":"PENDING_APPROVAL"}', audit3Hash),
  previewAudit(3, 'PAYMENT_DECISION', 'agt_demo', 22, '{"amount_paise":18000,"payment_id":"pay_preview_7","reason_codes":[],"status":"SETTLED"}', audit2Hash),
  previewAudit(2, 'POLICY_CHANGE', 'owner@example.com', 400, '{"version":3}', genesis),
]

export const PREVIEW_POLICIES: PolicyRecord[] = [
  { version: 3, max_per_txn_paise: 50000, approval_above_paise: 30000, daily_limit_paise: 120000, allowed_categories: ['food', 'groceries', 'dev-tools'], payee_mode: 'ALLOWLIST', velocity_max: 5, velocity_window_s: 120, auto_freeze_on_velocity: true, created_at: previewDate(400), created_by: 'owner@example.com' },
  { version: 2, max_per_txn_paise: 40000, approval_above_paise: 25000, daily_limit_paise: 100000, allowed_categories: ['food', 'groceries'], payee_mode: 'ALLOWLIST', velocity_max: 5, velocity_window_s: 120, auto_freeze_on_velocity: true, created_at: previewDate(1400), created_by: 'owner@example.com' },
  { version: 1, max_per_txn_paise: 50000, approval_above_paise: 30000, daily_limit_paise: 120000, allowed_categories: ['food', 'groceries', 'dev-tools'], payee_mode: 'ALLOWLIST', velocity_max: 5, velocity_window_s: 120, auto_freeze_on_velocity: true, created_at: previewDate(2400), created_by: 'system' },
]

export function usePaymentsFeed(): LiveResult<Payment[]> {
  return useLiveList(
    'payments-feed',
    (onData, onError) =>
      onSnapshot(
        query(collection(db, 'payments'), orderBy('created_at', 'desc'), limit(100)),
        (snap) => onData(snap.docs.map((item) => mapPayment(item.id, item.data()))),
        (error) => onError(snapshotError(error)),
      ),
    PREVIEW_PAYMENTS,
  )
}

export function usePendingApprovals(): LiveResult<Payment[]> {
  return useLiveList(
    'pending-approvals',
    (onData, onError) =>
      onSnapshot(
        query(
          collection(db, 'payments'),
          where('status', '==', 'PENDING_APPROVAL'),
          orderBy('created_at', 'desc'),
          limit(50),
        ),
        (snap) => onData(snap.docs.map((item) => mapPayment(item.id, item.data()))),
        (error) => onError(snapshotError(error)),
      ),
    PREVIEW_PAYMENTS.filter((item) => item.status === 'PENDING_APPROVAL'),
  )
}

export function useLedgerFeed(): LiveResult<LedgerEntry[]> {
  return useLiveList(
    'ledger-feed',
    (onData, onError) =>
      onSnapshot(
        query(collection(db, 'ledger'), orderBy('created_at', 'desc'), limit(100)),
        (snap) => onData(snap.docs.map((item) => mapLedger(item.id, item.data()))),
        (error) => onError(snapshotError(error)),
      ),
    PREVIEW_LEDGER,
  )
}

export function useAgents(): LiveResult<Agent[]> {
  return useLiveList(
    'agents',
    (onData, onError) =>
      onSnapshot(
        collection(db, 'agents'),
        (snap) => onData(snap.docs.map((item) => mapAgent(item.id, item.data())).sort((a, b) => a.agent_id.localeCompare(b.agent_id))),
        (error) => onError(snapshotError(error)),
      ),
    PREVIEW_AGENTS,
  )
}

export function usePayees(): LiveResult<Payee[]> {
  return useLiveList(
    'payees',
    (onData, onError) =>
      onSnapshot(
        collection(db, 'payees'),
        (snap) => onData(snap.docs.map((item) => mapPayee(item.id, item.data())).sort((a, b) => a.vpa.localeCompare(b.vpa))),
        (error) => onError(snapshotError(error)),
      ),
    PREVIEW_PAYEES,
  )
}

export function useAuditFeed(): LiveResult<AuditEntry[]> {
  return useLiveList(
    'audit-feed',
    (onData, onError) =>
      onSnapshot(
        query(collection(db, 'audit'), orderBy('seq', 'desc'), limit(100)),
        (snap) => onData(snap.docs.map((item) => mapAudit(item.id, item.data()))),
        (error) => onError(snapshotError(error)),
      ),
    PREVIEW_AUDIT,
  )
}

export function usePolicyHistory(): LiveResult<PolicyRecord[]> {
  return useLiveList(
    'policy-history',
    (onData, onError) =>
      onSnapshot(
        collection(db, 'policies'),
        (snap) =>
          onData(
            snap.docs
              .map((item) => mapPolicy(item.id, item.data()))
              .sort((a, b) => b.version - a.version),
          ),
        (error) => onError(snapshotError(error)),
      ),
    PREVIEW_POLICIES,
  )
}

export function usePolicyVersion(version: number | null): LiveResult<PolicyRecord | null> {
  const key = version === null ? 'policy-none' : `policy-${version}`
  return useLiveDoc(
    key,
    (onData, onError) => {
      if (version === null) {
        onData(null)
        return () => {}
      }
      return onSnapshot(
        doc(db, `policies/${version}`),
        (snap) => onData(snap.exists() ? mapPolicy(snap.id, snap.data()) : null),
        (error) => onError(snapshotError(error)),
      )
    },
    PREVIEW_POLICIES.find((item) => item.version === version) ?? null,
  )
}

export function useTopUpIntent(ref: string | null): LiveResult<TopUpIntent | null> {
  const key = ref === null ? 'topup-none' : `topup-${ref}`
  const previewIntent: TopUpIntent | null =
    PREVIEW && ref !== null
      ? {
          ref,
          amount_paise: 50000,
          status: 'PENDING',
          expires_at: new Date('2030-01-01T00:00:00Z'),
          utr: null,
          balance_paise: null,
        }
      : null
  return useLiveDoc<TopUpIntent>(
    key,
    (onData, onError) => {
      if (ref === null) {
        onData(null)
        return () => {}
      }
      return onSnapshot(
        doc(db, `topup_intents/${ref}`),
        (snap) => onData(snap.exists() ? mapTopUpIntent(snap.id, snap.data()) : null),
        (error) => onError(snapshotError(error)),
      )
    },
    previewIntent,
  )
}
