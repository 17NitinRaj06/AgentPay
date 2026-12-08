import { type FirebaseApp, getApps, initializeApp } from 'firebase/app'
import {
  type Auth,
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
  onIdTokenChanged,
  reauthenticateWithPopup,
} from 'firebase/auth'
import { type Firestore, connectFirestoreEmulator, getFirestore } from 'firebase/firestore'

const env = import.meta.env
const useEmulators = env.VITE_USE_EMULATORS === 'true'
const dev = import.meta.env.DEV

const projectId = env.VITE_FIREBASE_PROJECT_ID || 'agentupi-hack'

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || (dev ? 'demo-api-key' : ''),
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || (dev ? `${projectId}.firebaseapp.com` : ''),
  projectId,
  appId: env.VITE_FIREBASE_APP_ID || (dev ? '1:000000000000:web:0000000000000000000000' : ''),
}

function emulatorAddress(
  value: string | undefined,
  fallbackHost: string,
  fallbackPort: number,
): { host: string; port: number } {
  const raw = value?.trim() || `${fallbackHost}:${fallbackPort}`
  const separator = raw.lastIndexOf(':')
  if (separator === -1) {
    return { host: raw, port: fallbackPort }
  }
  const port = Number(raw.slice(separator + 1))
  return {
    host: raw.slice(0, separator),
    port: Number.isInteger(port) && port > 0 ? port : fallbackPort,
  }
}

export const firebaseApp: FirebaseApp = getApps()[0] ?? initializeApp(firebaseConfig)
export const auth: Auth = getAuth(firebaseApp)
export const db: Firestore = getFirestore(firebaseApp)

if (useEmulators && import.meta.env.DEV && !new URLSearchParams(window.location.search).has('preview')) {
  const authEmulator = emulatorAddress(env.VITE_AUTH_EMULATOR_HOST, '127.0.0.1', 9099)
  const firestoreEmulator = emulatorAddress(env.VITE_FIRESTORE_EMULATOR_HOST, '127.0.0.1', 8080)
  connectAuthEmulator(auth, `http://${authEmulator.host}:${authEmulator.port}`, { disableWarnings: true })
  connectFirestoreEmulator(db, firestoreEmulator.host, firestoreEmulator.port)
}

export const googleProvider = new GoogleAuthProvider()
googleProvider.setCustomParameters({ prompt: 'select_account' })

/**
 * Re-authenticate the current user with Google. Used once when the Core API
 * returns REAUTH_REQUIRED so the retried request carries a fresh auth_time.
 * Firebase updates the cached ID token during reauthentication; callers refresh
 * the token explicitly before retrying.
 */
export async function reauthenticateOwner(): Promise<void> {
  const user = auth.currentUser
  if (!user) {
    throw new Error('Not signed in')
  }
  await reauthenticateWithPopup(user, googleProvider)
  await user.getIdToken(true)
}

export { onIdTokenChanged }
