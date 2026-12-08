import { useEffect, useState } from 'react'

function routeFromHash(): string {
  const raw = window.location.hash.replace(/^#/, '')
  if (!raw.startsWith('/')) {
    return '/'
  }
  const queryIndex = raw.indexOf('?')
  return queryIndex === -1 ? raw : raw.slice(0, queryIndex)
}

function queryFromHash(): string {
  const raw = window.location.hash.replace(/^#/, '')
  const queryIndex = raw.indexOf('?')
  return queryIndex === -1 ? '' : raw.slice(queryIndex + 1)
}

export function navigate(path: string): void {
  if (window.location.hash.replace(/^#/, '') === path) {
    return
  }
  window.location.hash = path
}

/** Minimal hash router: Firebase Hosting serves index.html for every path. */
export function useHashRoute(): string {
  const [path, setPath] = useState(routeFromHash)

  useEffect(() => {
    const onChange = () => setPath(routeFromHash())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  return path
}

/** Query string of the current hash route, without the leading "?". */
export function useHashQuery(): URLSearchParams {
  const [query, setQuery] = useState(queryFromHash)

  useEffect(() => {
    const onChange = () => setQuery(queryFromHash())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  return new URLSearchParams(query)
}
