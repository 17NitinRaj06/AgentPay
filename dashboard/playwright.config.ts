import { defineConfig } from '@playwright/test'

const baseEnv: Record<string, string> = {}
for (const [key, value] of Object.entries(process.env)) {
  if (value !== undefined) {
    baseEnv[key] = value
  }
}

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080'
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'
const ownerEmail = process.env.E2E_OWNER_EMAIL ?? 'owner@example.com'
const ownerPassword = process.env.E2E_OWNER_PASSWORD ?? 'owner-password'
const viewerEmail = process.env.E2E_VIEWER_EMAIL ?? 'viewer@example.com'
const apiUrl = 'http://127.0.0.1:8000'
const dashboardUrl = 'http://127.0.0.1:5174'
const viewerDashboardUrl = 'http://127.0.0.1:5175'

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: dashboardUrl,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node e2e/start-backend.mjs',
      url: `${apiUrl}/healthz`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...baseEnv,
        FIRESTORE_EMULATOR_HOST: firestoreHost,
        FIREBASE_AUTH_EMULATOR_HOST: authHost,
        AUDIT_HMAC_KEY: 'e2e-audit-key',
        DEMO_MODE: 'true',
        GCP_PROJECT: 'agentupi-hack',
        DASHBOARD_ORIGIN: dashboardUrl,
      },
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5174 --strictPort --bypass-lock',
      url: dashboardUrl,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...baseEnv,
        VITE_USE_EMULATORS: 'true',
        VITE_AUTH_EMULATOR_HOST: authHost,
        VITE_FIRESTORE_EMULATOR_HOST: firestoreHost,
        VITE_API_BASE_URL: apiUrl,
        VITE_E2E_AUTH_EMAIL: ownerEmail,
        VITE_E2E_AUTH_PASSWORD: ownerPassword,
      },
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5175 --strictPort --bypass-lock',
      url: viewerDashboardUrl,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...baseEnv,
        VITE_USE_EMULATORS: 'true',
        VITE_AUTH_EMULATOR_HOST: authHost,
        VITE_FIRESTORE_EMULATOR_HOST: firestoreHost,
        VITE_API_BASE_URL: apiUrl,
        VITE_E2E_AUTH_EMAIL: viewerEmail,
        VITE_E2E_AUTH_PASSWORD: ownerPassword,
      },
    },
  ],
})
