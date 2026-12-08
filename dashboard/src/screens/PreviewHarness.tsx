import { Suspense } from 'react'
import type { User } from 'firebase/auth'

import { AppShell } from '../components/AppShell'
import { NoticeProvider } from '../components/NoticeContext'
import { ScreenFallback } from '../components/ScreenFallback'
import { useHashRoute } from '../lib/router'
import { findRoute } from '../routes'
import { screenMap } from '../screen-map'
import { PlaceholderPage } from './PlaceholderPage'

const mockUser = {
  uid: 'preview',
  email: 'owner@example.com',
  displayName: 'Owner',
  emailVerified: true,
} as unknown as User

/**
 * Dev-only visual harness. Renders the shell with a mock owner so the interface
 * can be reviewed without Firebase credentials. Excluded from production
 * bundles by the import.meta.env.DEV guard in main.tsx.
 */
export function PreviewHarness() {
  const path = useHashRoute()
  const route = findRoute(path)
  const Screen = screenMap[path]

  return (
    <NoticeProvider>
      <AppShell user={mockUser} onSignOut={() => {}}>
        {Screen ? (
          <Suspense fallback={<ScreenFallback />}>
            <Screen />
          </Suspense>
        ) : route ? (
          <PlaceholderPage title={route.label} description={route.description} />
        ) : null}
      </AppShell>
    </NoticeProvider>
  )
}
