import { createContext, useContext } from 'react'
import type { User } from 'firebase/auth'

export type AuthStatus = 'loading' | 'signed-out' | 'checking-claim' | 'owner' | 'denied'

export interface AuthContextValue {
  user: User | null
  status: AuthStatus
  signIn: () => Promise<void>
  signOut: () => Promise<void>
  refreshClaim: () => Promise<void>
  reauthenticate: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider')
  }
  return context
}
