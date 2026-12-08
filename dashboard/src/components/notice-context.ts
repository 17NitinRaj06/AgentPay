import { createContext, useContext } from 'react'

export interface Notice {
  kind: 'status' | 'alert'
  message: string
}

export interface NoticeContextValue {
  notice: Notice | null
  setNotice: (notice: Notice | null) => void
}

export const NoticeContext = createContext<NoticeContextValue | null>(null)

export function useNotice(): NoticeContextValue {
  const context = useContext(NoticeContext)
  if (!context) {
    throw new Error('useNotice must be used inside NoticeProvider')
  }
  return context
}
