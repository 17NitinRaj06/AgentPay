import { createConnection } from 'node:net'

import { getApps, initializeApp } from 'firebase-admin/app'
import { getAuth, type UserRecord } from 'firebase-admin/auth'

const OWNER_EMAIL = process.env.E2E_OWNER_EMAIL ?? 'owner@example.com'
const OWNER_PASSWORD = process.env.E2E_OWNER_PASSWORD ?? 'owner-password'
const VIEWER_EMAIL = process.env.E2E_VIEWER_EMAIL ?? 'viewer@example.com'

function parseHostPort(value: string): { host: string; port: number } {
  const separator = value.lastIndexOf(':')
  if (separator === -1) {
    return { host: value, port: 0 }
  }
  return { host: value.slice(0, separator), port: Number(value.slice(separator + 1)) }
}

async function assertReachable(value: string, name: string): Promise<void> {
  const { host, port } = parseHostPort(value)
  if (!host || !Number.isInteger(port) || port <= 0) {
    throw new Error(`${name} emulator address is invalid: ${value}`)
  }
  await new Promise<void>((resolve, reject) => {
    const socket = createConnection({ host, port })
    const fail = (error: Error) => {
      socket.destroy()
      reject(
        new Error(
          `${name} emulator is not reachable at ${value}. Start the emulators before running E2E. (${error.message})`,
        ),
      )
    }
    socket.setTimeout(3000)
    socket.once('connect', () => {
      socket.end()
      resolve()
    })
    socket.once('timeout', () => fail(new Error('timed out')))
    socket.once('error', (error) => fail(error))
  })
}

export default async function globalSetup(): Promise<void> {
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080'
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'

  await assertReachable(firestoreHost, 'Firestore')
  await assertReachable(authHost, 'Firebase Auth')

  process.env.FIRESTORE_EMULATOR_HOST = firestoreHost
  process.env.FIREBASE_AUTH_EMULATOR_HOST = authHost
  const projectId = process.env.GCLOUD_PROJECT ?? 'agentupi-hack'
  process.env.GCLOUD_PROJECT = projectId
  process.env.GOOGLE_CLOUD_PROJECT = projectId

  const app = getApps()[0] ?? initializeApp({ projectId })
  const auth = getAuth(app)

  let user: UserRecord
  try {
    user = await auth.getUserByEmail(OWNER_EMAIL)
  } catch {
    user = await auth.createUser({ email: OWNER_EMAIL, password: OWNER_PASSWORD, emailVerified: true })
  }
  await auth.updateUser(user.uid, { password: OWNER_PASSWORD, emailVerified: true })
  await auth.setCustomUserClaims(user.uid, { owner: true })
  console.log(`[e2e] owner ready: ${OWNER_EMAIL} (${user.uid})`)

  let viewer: UserRecord
  try {
    viewer = await auth.getUserByEmail(VIEWER_EMAIL)
  } catch {
    viewer = await auth.createUser({ email: VIEWER_EMAIL, password: OWNER_PASSWORD, emailVerified: true })
  }
  await auth.updateUser(viewer.uid, { password: OWNER_PASSWORD, emailVerified: true })
  await auth.setCustomUserClaims(viewer.uid, {})
  console.log(`[e2e] non-owner ready: ${VIEWER_EMAIL} (${viewer.uid})`)
}
