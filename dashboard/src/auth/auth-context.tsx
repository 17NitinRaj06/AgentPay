import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  getIdTokenResult,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth'

import { setApiReauthenticate, setApiTokenProvider } from '../lib/api'
import { auth, googleProvider, reauthenticateOwner } from '../lib/firebase'
import { AuthContext, type AuthContextValue, type AuthStatus } from './auth-context-value'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(() => auth.currentUser)
  const [status, setStatus] = useState<AuthStatus>(() => (auth.currentUser ? 'checking-claim' : 'loading'))
  const checkId = useRef(0)

  const checkClaim = useCallback(async (nextUser: User) => {
    const id = ++checkId.current
    setStatus('checking-claim')
    try {
      const result = await getIdTokenResult(nextUser)
      if (checkId.current !== id) {
        return
      }
      setStatus(result.claims.owner === true ? 'owner' : 'denied')
    } catch {
      if (checkId.current === id) {
        setStatus('denied')
      }
    }
  }, [])

  useEffect(() => {
    return onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser)
      if (nextUser) {
        void checkClaim(nextUser)
      } else {
        checkId.current += 1
        setStatus('signed-out')
      }
    })
  }, [checkClaim])

  useEffect(() => {
    if (!import.meta.env.DEV) {
      return
    }
    const email = import.meta.env.VITE_E2E_AUTH_EMAIL
    const password = import.meta.env.VITE_E2E_AUTH_PASSWORD
    if (!email || !password || auth.currentUser) {
      return
    }
    void signInWithEmailAndPassword(auth, email, password).catch(() => undefined)
  }, [])

  useEffect(() => {
    setApiTokenProvider(async () => {
      if (!auth.currentUser) {
        return null
      }
      return auth.currentUser.getIdToken()
    })
    setApiReauthenticate(reauthenticateOwner)
    return () => {
      setApiTokenProvider(async () => null)
      setApiReauthenticate(null)
    }
  }, [])

  const signIn = useCallback(async () => {
    await signInWithPopup(auth, googleProvider)
  }, [])

  const signOut = useCallback(async () => {
    checkId.current += 1
    await firebaseSignOut(auth)
  }, [])

  const refreshClaim = useCallback(async () => {
    const current = auth.currentUser
    if (!current) {
      return
    }
    await current.getIdToken(true)
    await checkClaim(current)
  }, [checkClaim])

  const reauthenticate = useCallback(async () => {
    await reauthenticateOwner()
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({ user, status, signIn, signOut, refreshClaim, reauthenticate }),
    [user, status, signIn, signOut, refreshClaim, reauthenticate],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
