export interface RouteDef {
  path: string
  label: string
  description: string
}

export interface NavGroup {
  label: string
  items: RouteDef[]
}

export const routes: RouteDef[] = [
  {
    path: '/',
    label: 'Overview',
    description: 'Balance, daily usage, vault status and recent activity.',
  },
  {
    path: '/approvals',
    label: 'Approvals',
    description: 'Payments waiting on an owner decision before they settle.',
  },
  {
    path: '/payments',
    label: 'Payments and ledger',
    description: 'Payment history and the append-only ledger.',
  },
  {
    path: '/policy',
    label: 'Policy',
    description: 'Limits, categories, payee mode and velocity rules.',
  },
  {
    path: '/agents',
    label: 'Agents',
    description: 'Agent tokens, per-agent budget and revocation.',
  },
  {
    path: '/audit',
    label: 'Audit',
    description: 'HMAC audit chain and independent log cross-check.',
  },
  {
    path: '/scenarios',
    label: 'Scenarios',
    description: 'Deterministic demo presets and reset.',
  },
  {
    path: '/top-up',
    label: 'Top-up',
    description: 'Simulated top-up and confirmation.',
  },
]

export const navGroups: NavGroup[] = [
  {
    label: 'Operations',
    items: routes.slice(0, 5),
  },
  {
    label: 'Governance',
    items: routes.slice(5, 7),
  },
  {
    label: 'Simulation',
    items: routes.slice(7),
  },
]

export function findRoute(path: string): RouteDef | undefined {
  return routes.find((route) => route.path === path)
}
