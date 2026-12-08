# Owner Dashboard

React + Vite + TypeScript + Tailwind dashboard for the AgentUPI Vault owner. Simulation only:
every screen is labeled "Simulated settlement. No real funds." and no UPI deep links are produced.

Implements the dashboard shell and all eight screens in `docs/08-DASHBOARD.md`: Overview,
Approvals, Payments and Ledger, Policy, Agents, Audit, Scenarios and Top-Up.

## Screens

| Screen | Screenshot |
| --- | --- |
| Overview | <img src="screenshots/overview.png" alt="Overview screen with balance, usage and recent payments" width="420"> |
| Approvals | <img src="screenshots/approvals.png" alt="Approvals screen comparing user instruction and requested payment" width="420"> |
| Payments and ledger | <img src="screenshots/payments.png" alt="Payments table with filters and expandable rows" width="420"> |
| Policy | <img src="screenshots/policy.png" alt="Policy form with limits, categories and payee registry" width="420"> |
| Agents | <img src="screenshots/agents.png" alt="Agents screen with create form and agent token list" width="420"> |
| Audit | <img src="screenshots/audit.png" alt="Audit chain list with verification panel" width="420"> |
| Scenarios | <img src="screenshots/scenarios.png" alt="Scenario presets with expected and actual results" width="420"> |
| Top-up | <img src="screenshots/top-up.png" alt="Top-up screen with amount chips and QR panel" width="420"> |
| Simulated payment | <img src="screenshots/sim-pay.png" alt="Standalone simulated payment confirmation screen" width="420"> |
| Sign-in | <img src="screenshots/sign-in.png" alt="Owner sign-in screen" width="420"> |
| Access denied | <img src="screenshots/access-denied.png" alt="Access denied screen for a signed-in non-owner" width="420"> |

## Run

```powershell
cp .env.example .env
npm install
npm run dev
```

Real sign-in needs the Firebase web config in `.env`. Values are public and safe in the bundle.
Local development can point Auth and Firestore at the emulators with `VITE_USE_EMULATORS=true`.
Without a config the dev build still renders the sign-in screen using placeholder values; sign-in
itself will fail until real values are supplied.

Scripts: `npm run dev`, `npm run build`, `npm run preview`, `npm run lint`, `npm test`,
`npm run test:e2e`.

## Data flow

- Google sign-in via Firebase Auth. `OwnerGate` checks the `owner` claim on every ID-token change;
  users without it see the access-denied screen.
- Owner reads use Firestore `onSnapshot` under the owner-only security rules: vault, active policy,
  daily spend, pending approvals, payments, ledger, agents, payees, audit entries, policy history
  and top-up intents. Lists have loading, empty and error states.
- Every write goes through the Core API: freeze/unfreeze, approve/reject, policy save, payee
  add/remove, agent create/revoke, top-up intent/confirmation, scenario run and demo reset. The
  browser never writes to Firestore.
- Requests carry `Authorization: Bearer <ID token>`. On `401 REAUTH_REQUIRED` the client opens one
  Google re-authentication popup and retries once. Step-up is required by the routes the spec marks
  sensitive.
- Tokens stay in the Firebase SDK and request layer. They are never logged or persisted in app
  state. Agent tokens are shown once in a dialog and cleared when it closes.

## Routes

| Path | Screen |
| --- | --- |
| `/` | Overview: balance, held, spendable, daily usage, pending count, last five payments |
| `/approvals` | Pending queue with instruction vs request, reason codes, expiry, approve/reject |
| `/payments` | Payments and ledger tabs, filters, expandable rows, running balance and held |
| `/policy` | Limits, categories, velocity, payee registry, version history |
| `/agents` | Agent list, create with token-once dialog, budget, revoke |
| `/audit` | Audit chain entries, expandable data, Verify now result |
| `/scenarios` | Ten presets with expected and actual results, demo reset |
| `/top-up` | Amount chips/custom amount, QR to `/sim-pay`, confirmed UTR and new balance |
| `/sim-pay?ref=...` | Standalone simulated payment confirmation screen |

Hash routing is used so Firebase Hosting can serve one `index.html` for every path.

## Design tokens

Defined in `src/styles.css` under `@theme` (Tailwind v4). Only these colors are emitted.

| Token | Value | Use |
| --- | --- | --- |
| `canvas` | `#f5f6f8` | App background |
| `surface` | `#ffffff` | Cards, bars, dialogs |
| `recessed` | `#eceef1` | Subtle fills, banner |
| `border` / `border-strong` | `#dcdfe4` / `#c3c8d0` | Hairlines, control outlines |
| `ink` / `ink-2` / `ink-3` | `#14161a` / `#5a616b` / `#6b7280` | Primary, secondary, tertiary text |
| `accent` / `accent-hover` / `accent-tint` | `#0b6b63` / `#095a53` / `#e6f2f0` | Single accent |
| `success-ink` / `success-tint` | `#146c2e` / `#e7f4ec` | Active, settled |
| `warning-ink` / `warning-tint` | `#8a5300` / `#fdf3df` | Pending, frozen |
| `danger-ink` / `danger-tint` / `danger-hover` | `#b3261e` / `#fdecea` / `#8f1d17` | Destructive actions, errors |
| `neutral-ink` / `neutral-tint` | `#3f4650` / `#eceef1` | Informational chips |

System font stack; tabular numerals (`.num`) for money and ratios.

## Components

`StatusChip`, `Badge`, `MoneyText`, `UsageBar`, `ConfirmDialog`, `TokenRevealDialog`,
`CopyButton`, `ExpiryCountdown`, `IntentCompare`, `ReasonCodeList`, `Tabs`, `Panel`, `Field`,
`LoadingState`, `EmptyState` / `ErrorState`, `SimBanner`, `Page`, `OwnerGate`, `AppShell`, `TopBar`,
`SideNav` / `MobileNav`, plus the auth, notice and vault contexts.

## Accessibility and layout

- Keyboard operable: skip link moves focus to `main` without changing the route; route changes
  move focus to `main`; tabs support Arrow/Home/End; dialogs use native `<dialog>` with Esc and
  focus restore; visible focus rings; reduced motion honored.
- Status is text plus color, never color alone. Tables have captions, headers and named scroll
  regions. Forms use real labels, `aria-invalid` and `aria-describedby` errors.
- Responsive down to 390 px. Below `lg` the sidebar becomes a native `<dialog>` drawer. Wide tables
  scroll inside their own region, never the page.
- Automated audit with Playwright + `axe-core` (WCAG 2.0/2.1/2.2 A/AA): 0 violations across all
  eight screens at 1440 px, the token dialog, the ledger tab and post-approval state; 0 console
  errors; no page overflow at 1440, 1024 or 390 px.

## Dev preview harness

In development only, `?preview=/path` renders the shell with a mock owner and local mock data, e.g.
`http://localhost:5173/?preview=/approvals`. Add `&mock=empty`, `&mock=error` or `&mock=loading` to
exercise screen states. Write actions return canned preview responses; nothing reaches the Core or
Firestore. The harness is excluded from production builds.

## Tests

- `npm test`: Vitest unit tests for INR-to-paise parsing/formatting and policy validation.
- `npm run test:e2e`: Playwright against the real Core API, Firebase Auth emulator and
  Firestore emulator. Covers owner login, top-up through the QR and `/sim-pay` confirmation screen,
  agent creation, a real agent payment, owner approval, audit verification and tamper detection,
  non-owner access denial, agent-token rejection, and agent-token non-persistence. It also runs
  axe on every screen and refreshes `screenshots/`. The suite fails if either emulator is
  unavailable. Start the emulators first and set
  `FIRESTORE_EMULATOR_HOST` / `FIREBASE_AUTH_EMULATOR_HOST` (defaults
  `127.0.0.1:8080` / `127.0.0.1:9099`). `npm run test:e2e:install` installs Chromium.
- `npm run build`: TypeScript project build plus Vite production bundle. All chunks are under
  500 kB after code splitting.
- `npm run lint`: oxlint, clean.
- Browser audit harness lives outside the repo in the demo workspace; it drives the preview
  harness with Playwright and `axe-core`.

## Known gaps

- Scenario 10 in `docs/09` lists `INTENT_MISMATCH` alongside `PAYEE_NOT_ALLOWLISTED`. The policy
  engine short-circuits hard blocking checks before intent, so the actual result is
  `PAYEE_NOT_ALLOWLISTED`; the Scenarios screen says so in its note.
