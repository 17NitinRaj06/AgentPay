import { useEffect, useState } from 'react'

import { Badge } from '../components/Badge'
import { MoneyText } from '../components/MoneyText'
import { ReasonCodeList } from '../components/ReasonCodeList'
import { StatusChip } from '../components/StatusChip'
import { UsageBar } from '../components/UsageBar'

const navLinks = [
  { id: 'about', label: 'About' },
  { id: 'how-it-works', label: 'How it works' },
  { id: 'usage', label: 'Usage' },
  { id: 'controls', label: 'Controls' },
  { id: 'faq', label: 'FAQ' },
]

const steps = [
  { title: 'Create an agent token', text: 'The owner creates a named agent token with an optional daily budget. The token is shown once.' },
  { title: 'Set policy', text: 'The owner sets limits, allowed categories, payee allowlist rules, velocity limits and approval threshold.' },
  { title: 'Agent requests a payment', text: 'The agent sends payee VPA, amount, category, note, idempotency key and intent to the payment API or MCP tool.' },
  { title: 'Policy decides or owner approves', text: 'The engine settles, blocks with reason codes, or holds the request for owner approval before settlement.' },
]

const ownerSteps = [
  'Sign in with the Google account that holds the owner claim.',
  'Top up the simulated vault and review the vault balance and daily spend.',
  'Set policy limits, allowed categories and velocity rules.',
  'Create an agent, copy its token once, and keep it outside the browser.',
  'Review pending approvals and approve or reject requests that cross the threshold.',
  'Freeze the vault if you need to stop new payment attempts.',
  'Verify the audit chain and review the ledger for recorded money movement.',
]

const controls = [
  { title: 'Per-transaction and daily limits', text: 'Blocks amounts above the per-transaction cap or vault daily limit.', excerpt: ['Per payment', 'max_per_txn_paise', 'Daily limit', 'daily_limit_paise'] },
  { title: 'Approval threshold', text: 'Amounts above the threshold become pending owner approval.', excerpt: ['Approval above', 'approval_above_paise', 'Result', 'PENDING_APPROVAL'] },
  { title: 'Allowed categories', text: 'Requests outside the configured category list are blocked.', excerpt: ['Allowed', 'policy.allowed_categories', 'Mode', 'allowlist_only'] },
  { title: 'Payee allowlist', text: 'Only active registered payees with a matching VPA can be paid.', excerpt: ['Payee', 'registered VPA', 'Match', 'category must match'] },
  { title: 'Velocity limits with auto-freeze', text: 'Too many attempts in the rolling window are blocked. Velocity-triggered freezes are handled by the payment flow.', excerpt: ['Max attempts', 'velocity_max_attempts', 'Window', 'velocity_window_seconds'] },
  { title: 'Per-agent budgets and revoke', text: 'Each agent can have a daily budget. Revoked agent tokens are blocked on next use.', excerpt: ['Agent budget', 'budget_daily_paise', 'Revoked token', 'AGENT_REVOKED'] },
  { title: 'Vault freeze', text: 'A frozen vault blocks new payment attempts and prevents pending approvals from settling.', excerpt: ['Status', 'FROZEN', 'Effect', 'new attempts blocked'] },
  { title: 'Append-only ledger', text: 'Money movement is recorded as ledger entries with running balance and held amount.', excerpt: ['Ledger', 'append-only entries', 'Totals', 'balance / held'] },
  { title: 'Hash-chained audit with verification', text: 'Every state change appends an HMAC audit entry. Verification recomputes the chain.', excerpt: ['Entry', 'event + prev hash', 'Check', 'end-to-end verify'] },
]

const flowSteps = [
  'Request received',
  'Vault frozen / agent revoked',
  'Amount valid',
  'Velocity window',
  'Payee allowlist / category checks',
  'Per-transaction limit',
  'Daily and agent budget limits',
  'Available balance',
  'Intent check',
  'Approval threshold',
]

const scenarios = [
  'Small payment', 'Approval required', 'Overspend / unknown payee', 'Wrong category', 'Injection containment',
  'Velocity burst', 'Daily cap', 'Frozen vault', 'Duplicate request', 'Indirect injection',
]

const faqs = [
  { q: 'Does it move real money?', a: 'No. Settlement is simulated and no real funds are used. Top-up and payment confirmation are labelled as simulations.' },
  { q: 'Who can sign in?', a: 'Only a Google account with the owner claim. Accounts without the claim see an access-denied screen.' },
  { q: 'What happens when the vault is frozen?', a: 'New payment attempts are blocked. Pending approvals cannot settle while the vault is frozen. Unfreezing allows new requests again.' },
  { q: 'How do approvals work?', a: 'If an amount is above the approval threshold, the request becomes pending. The owner can approve or reject it. Approval requires a recent sign-in; rejection does not require reauthentication.' },
  { q: 'What does the audit prove?', a: 'Each audit entry stores event data, a previous hash and an HMAC hash. Verification recomputes the chain from start to end and reports the first broken entry if any.' },
  { q: 'What can a revoked token do?', a: 'A revoked agent token is blocked on its next request with AGENT_REVOKED.' },
  { q: 'What are the current limits?', a: 'Payee mode is allowlist-only. Simulated top-up allows up to INR 1,00,000 per top-up and a maximum vault balance of INR 5,00,000. Demo data can be reset from Scenarios.' },
]

const agentRequest = `POST /v1/payments
Authorization: Bearer <agent-token>
Content-Type: application/json

{
  "payee_vpa": "grocer.mart@oksim",
  "amount_inr": 420.00,
  "category": "groceries",
  "note": "Weekly groceries",
  "idempotency_key": "unique-key-16chars",
  "intent": {
    "instruction": "Pay 420 to grocer.mart@oksim for groceries",
    "reason": "Approved grocery purchase"
  }
}`

export function LandingPage() {
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])

  async function copyRequest() {
    try {
      await navigator.clipboard.writeText(agentRequest)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch { /* ignore */ }
  }

  return (
    <div className="landing">
      <a href="#main" className="sr-only-focusable">Skip to content</a>

      <header className="landing-nav" data-scrolled={scrolled ? 'true' : 'false'}>
        <div className="landing-section landing-nav__inner">
          <a href="/" className="landing-brand" aria-label="AgentUPI Vault home">
            <img src="/logo-brand.png" alt="AgentUPI" />
          </a>
          <nav aria-label="Landing" className="landing-nav__links">
            {navLinks.map((link) => <a key={link.id} href={`#${link.id}`} data-scroll-to={link.id} onClick={(e) => { e.preventDefault(); document.getElementById(link.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); window.history.replaceState(null, '', window.location.pathname + window.location.search); setMenuOpen(false); }}>{link.label}</a>)}
          </nav>
          <div className="landing-nav__actions">
            <a href="/sign-in" className="ui-btn ui-btn-primary ui-btn-sm">Owner sign-in</a>
            <div className="landing-menu">
              <button type="button" aria-label="Open menu" aria-expanded={menuOpen} aria-controls={menuOpen ? 'landing-menu' : undefined} onClick={() => setMenuOpen((o) => !o)} className="ui-btn ui-btn-icon ui-btn-secondary">
                <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M3 5h14M3 10h14M3 15h14" /></svg>
              </button>
              {menuOpen ? (
                <div id="landing-menu" className="landing-menu__panel">
                  {navLinks.map((link) => <a key={link.id} href={`#${link.id}`} data-scroll-to={link.id} onClick={(e) => { e.preventDefault(); document.getElementById(link.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); window.history.replaceState(null, '', window.location.pathname + window.location.search); setMenuOpen(false); }}>{link.label}</a>)}
                  <a href="/sign-in" onClick={() => setMenuOpen(false)}>Owner sign-in</a>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="focus:outline-none">
        <section className="landing-hero">
          <div className="landing-section landing-hero__grid">
            <div>
              <p className="landing-eyebrow">AgentUPI Vault</p>
              <h1 className="landing-hero__title">A spending vault for AI agents, with owner-set rules.</h1>
              <p className="landing-hero__lead">Create agent tokens, set limits, allowlist payees, and approve unusual payments before they settle. Every decision is recorded in a verifiable audit trail.</p>
              <div className="landing-hero__actions">
                <a href="/sign-in" className="ui-btn ui-btn-primary">Owner sign-in</a>
                <a href="#how-it-works" data-scroll-to="how-it-works" className="ui-btn ui-btn-secondary" onClick={(e) => { e.preventDefault(); document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); window.history.replaceState(null, '', window.location.pathname + window.location.search); }}>See how it works</a>
              </div>
              <p className="landing-hero__note">Simulation only. No real funds are moved.</p>
            </div>
            <figure className="landing-frame m-0" aria-label="Dashboard preview">
              <div className="landing-frame__bar">
                <span className="landing-frame__dots" aria-hidden="true"><span /><span /><span /></span>
                <span className="landing-frame__url">dashboard / overview</span>
              </div>
              <div className="landing-frame__body">
                <section className="ui-card p-5">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-md font-semibold">Vault</h2>
                    <StatusChip label="Vault active" variant="success" />
                  </div>
                  <dl className="m-0 mt-4 grid grid-cols-3 gap-3">
                    <div><dt className="text-xs text-ink-3">Balance</dt><dd className="m-0 mt-1"><MoneyText paise={200000} size="sm" /></dd></div>
                    <div><dt className="text-xs text-ink-3">Held</dt><dd className="m-0 mt-1"><MoneyText paise={42000} size="sm" /></dd></div>
                    <div><dt className="text-xs text-ink-3">Spendable</dt><dd className="m-0 mt-1"><MoneyText paise={158000} size="sm" /></dd></div>
                  </dl>
                  <div className="mt-5">
                    <UsageBar label="Daily spend" spentPaise={18000} limitPaise={120000} detail="?180.00 of ?1,200.00 limit" />
                  </div>
                </section>
                <section className="ui-card p-5">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-md font-semibold">Pending approval</h3>
                    <Badge label="Pending approval" variant="warning" />
                  </div>
                  <p className="mt-4 break-all font-mono text-sm text-ink-2">grocer.mart@oksim</p>
                  <p className="mt-2"><MoneyText paise={42000} size="lg" /></p>
                  <div className="mt-4"><ReasonCodeList codes={['APPROVAL_REQUIRED']} /></div>
                </section>
              </div>
            </figure>
          </div>
        </section>

        <section id="about" className="landing-section landing-block" aria-labelledby="about-title">
          <div className="landing-split">
            <div>
              <p className="landing-eyebrow">About</p>
              <h2 id="about-title" className="landing-section__title">Agent payments need limits, not blind trust.</h2>
            </div>
            <div className="landing-prose">
              <p>AgentUPI Vault is a simulated payment vault for AI agents. The owner creates scoped agent tokens, sets policy rules, and reviews approvals from a dashboard.</p>
              <p>When an agent holds raw payment credentials, a wrong payee, a prompt injection, or a burst of requests can spend before a person sees it. A vault with limits checks every request before it settles.</p>
              <p>Settlement is simulated and no real funds move.</p>
            </div>
          </div>
        </section>

        <section id="how-it-works" className="landing-section landing-block landing-block--border" aria-labelledby="how-title">
          <p className="landing-eyebrow">How it works</p>
          <h2 id="how-title" className="landing-section__title">Four steps from request to decision.</h2>
          <ol className="landing-steps">
            {steps.map((step, index) => (
              <li key={step.title} className="landing-step">
                <span className="landing-step__num">{String(index + 1).padStart(2, '0')}</span>
                <h3 className="landing-step__title">{step.title}</h3>
                <p className="landing-step__text">{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="usage" className="landing-section landing-block" aria-labelledby="usage-title">
          <p className="landing-eyebrow">Usage</p>
          <h2 id="usage-title" className="landing-section__title">How owners and agent developers use it.</h2>
          <div className="landing-split landing-split--wide">
            <div>
              <h3 className="landing-feature__title">For owners</h3>
              <ol className="landing-usage-list">
                {ownerSteps.map((item) => <li key={item}>{item}</li>)}
              </ol>
            </div>
            <div>
              <h3 className="landing-feature__title">For agent developers</h3>
              <p className="landing-feature__text">Authenticate with the agent bearer token and call the payment endpoint. Include an idempotency key and an intent that matches the payee and amount. The response returns status, reason codes and explanation.</p>
              <div className="landing-code mt-4">
                <div className="landing-code__bar">
                  <span className="landing-excerpt__caption">Payment request</span>
                  <button type="button" className="landing-copy" onClick={() => void copyRequest()}>{copied ? 'Copied' : 'Copy'}</button>
                </div>
                <pre className="landing-code__pre"><code>{agentRequest}</code></pre>
              </div>
            </div>
          </div>
        </section>

        <section id="controls" className="landing-section landing-block landing-block--border" aria-labelledby="controls-title">
          <p className="landing-eyebrow">Controls</p>
          <h2 id="controls-title" className="landing-section__title">Real controls, enforced by the policy engine.</h2>
          <p className="landing-section__lead">Each rule is checked in code. Decisions return reason codes, not just a pass or fail.</p>
          <div className="landing-controls">
            {controls.map((item) => (
              <article key={item.title} className="landing-control">
                <h3 className="landing-feature__title">{item.title}</h3>
                <p className="landing-feature__text">{item.text}</p>
                <dl className="landing-control__excerpt">
                  {item.excerpt.map((value, i) => (
                    <div key={i} className="landing-excerpt__row">
                      <dt>{i % 2 === 0 ? value : ''}</dt>
                      <dd>{i % 2 === 0 ? item.excerpt[i + 1] ?? '' : ''}</dd>
                    </div>
                  )).filter((_, i) => i % 2 === 0)}
                </dl>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-section landing-block" aria-labelledby="flow-title">
          <p className="landing-eyebrow">Decision flow</p>
          <h2 id="flow-title" className="landing-section__title">A deterministic evaluation path.</h2>
          <p className="landing-section__lead">The engine evaluates requests in a fixed order. Blocking checks run first; intent and approval threshold can produce a pending decision.</p>
          <div className="landing-flow" aria-label="Policy evaluation order">
            {flowSteps.map((label, i) => (
              <div key={label} className="landing-flow__step">
                <span className="landing-flow__num">{i + 1}</span>
                <span className="landing-flow__label">{label}</span>
              </div>
            ))}
          </div>
          <div className="landing-flow__outcomes">
            <div className="landing-outcome"><span className="landing-outcome__dot landing-outcome__dot--success" aria-hidden="true" />Settled (APPROVE)</div>
            <div className="landing-outcome"><span className="landing-outcome__dot landing-outcome__dot--warn" aria-hidden="true" />Pending approval</div>
            <div className="landing-outcome"><span className="landing-outcome__dot landing-outcome__dot--danger" aria-hidden="true" />Rejected with reason codes</div>
          </div>
        </section>

        <section className="landing-section landing-block landing-block--border" aria-labelledby="scenarios-title">
          <p className="landing-eyebrow">Scenarios</p>
          <h2 id="scenarios-title" className="landing-section__title">Ten deterministic presets.</h2>
          <p className="landing-section__lead">The dashboard includes preset scenarios for settled payments, approvals, blocks, velocity auto-freeze, daily cap, frozen vault, duplicate requests and injection containment. Demo data can be reset.</p>
          <div className="landing-scenario-list">
            {scenarios.map((name) => <span key={name} className="landing-scenario-pill">{name}</span>)}
          </div>
          <p className="mt-6"><a href="/sign-in" className="landing-inline-link">Sign in to run scenarios</a></p>
        </section>

        <section id="faq" className="landing-section landing-block" aria-labelledby="faq-title">
          <p className="landing-eyebrow">FAQ</p>
          <h2 id="faq-title" className="landing-section__title">Questions, answered plainly.</h2>
          <div className="landing-faq">
            {faqs.map((item) => (
              <details key={item.q} className="landing-faq__item">
                <summary className="landing-faq__q">{item.q}</summary>
                <p className="landing-faq__a">{item.a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <section className="landing-band" aria-labelledby="band-title">
        <div className="landing-section landing-band__inner">
          <img src="/logo-white.png" alt="AgentUPI" className="landing-band__logo" />
          <div>
            <h2 id="band-title" className="landing-band__title">Owner sign-in</h2>
            <p className="landing-band__lead">Access requires the Google account that holds the owner claim for this vault.</p>
          </div>
          <a href="/sign-in" className="landing-band__button">Continue to sign-in</a>
        </div>
      </section>

      <footer className="landing-footer">
        <div className="landing-section landing-footer__inner">
          <div className="landing-footer__brand">
            <img src="/logo-brand.png" alt="AgentUPI" />
            <p>AgentUPI Vault</p>
          </div>
          <nav aria-label="Footer" className="landing-footer__links">
            {navLinks.map((link) => <a key={link.id} href={`#${link.id}`} data-scroll-to={link.id} onClick={(e) => { e.preventDefault(); document.getElementById(link.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); window.history.replaceState(null, '', window.location.pathname + window.location.search); setMenuOpen(false); }}>{link.label}</a>)}
            <a href="/sign-in">Owner sign-in</a>
          </nav>
        </div>
        <div className="landing-section landing-footer__meta">
          <p>Simulation only. No real funds are moved.</p>
        </div>
      </footer>
    </div>
  )
}
