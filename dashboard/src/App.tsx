import { Suspense, useEffect } from 'react'

import { AuthProvider } from './auth/auth-context'
import { NoticeProvider } from './components/NoticeContext'
import { useNotice } from './components/notice-context'
import { OwnerGate } from './components/OwnerGate'
import { ScreenFallback } from './components/ScreenFallback'
import { useHashRoute } from './lib/router'
import { findRoute, routes } from './routes'
import { screenMap } from './screen-map'
import { PlaceholderPage } from './screens/PlaceholderPage'

export function App() {
  return (
    <AuthProvider>
      <NoticeProvider>
        <OwnerGate>
          <ShellRoutes />
        </OwnerGate>
      </NoticeProvider>
    </AuthProvider>
  )
}

function ShellRoutes() {
  const path = useHashRoute()
  const { setNotice } = useNotice()

  useEffect(() => {
    if (!window.location.hash) {
      window.location.hash = '#/'
    }
  }, [])

  useEffect(() => {
    setNotice(null)
    const route = findRoute(path)
    document.title = route ? `${route.label} · AgentUPI Vault` : 'AgentUPI Vault'
  }, [path, setNotice])

  const route = findRoute(path)

  if (!route) {
    return (
      <div className="mx-auto max-w-[1200px] px-6 py-10">
        <h1 className="text-xl">Page not found</h1>
        <p className="mt-2 text-sm text-ink-2">
          This route does not exist. Use the navigation to pick a screen.
        </p>
        <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {routes.map((item) => (
            <li key={item.path}>
              <a className="font-semibold text-accent hover:underline" href={`#${item.path}`}>
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  const Screen = screenMap[path]
  if (Screen) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <Screen />
      </Suspense>
    )
  }

  return <PlaceholderPage title={route.label} description={route.description} />
}
