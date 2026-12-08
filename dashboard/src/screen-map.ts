import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

const OverviewPage = lazy(() =>
  import('./screens/OverviewPage').then((module) => ({ default: module.OverviewPage })),
)
const ApprovalsPage = lazy(() =>
  import('./screens/ApprovalsPage').then((module) => ({ default: module.ApprovalsPage })),
)
const PaymentsPage = lazy(() =>
  import('./screens/PaymentsPage').then((module) => ({ default: module.PaymentsPage })),
)
const PolicyPage = lazy(() =>
  import('./screens/PolicyPage').then((module) => ({ default: module.PolicyPage })),
)
const AgentsPage = lazy(() =>
  import('./screens/AgentsPage').then((module) => ({ default: module.AgentsPage })),
)
const AuditPage = lazy(() =>
  import('./screens/AuditPage').then((module) => ({ default: module.AuditPage })),
)
const ScenariosPage = lazy(() =>
  import('./screens/ScenariosPage').then((module) => ({ default: module.ScenariosPage })),
)
const TopUpPage = lazy(() =>
  import('./screens/TopUpPage').then((module) => ({ default: module.TopUpPage })),
)

export const screenMap: Record<string, LazyExoticComponent<ComponentType>> = {
  '/': OverviewPage,
  '/approvals': ApprovalsPage,
  '/payments': PaymentsPage,
  '/policy': PolicyPage,
  '/agents': AgentsPage,
  '/audit': AuditPage,
  '/scenarios': ScenariosPage,
  '/top-up': TopUpPage,
}
