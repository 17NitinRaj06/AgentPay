import { useEffect, useMemo, useState, type ReactNode } from 'react'

import { NoticeContext, type Notice, type NoticeContextValue } from './notice-context'

/** Shell-scoped notices. Status notices auto-clear; alerts stay until replaced. */
export function NoticeProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice | null>(null)

  useEffect(() => {
    if (notice?.kind !== 'status') {
      return
    }
    const timer = window.setTimeout(() => setNotice(null), 6000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const value = useMemo<NoticeContextValue>(() => ({ notice, setNotice }), [notice])
  return <NoticeContext.Provider value={value}>{children}</NoticeContext.Provider>
}
