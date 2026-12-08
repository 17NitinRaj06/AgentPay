import { expect, type APIRequestContext, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

export const API_URL = 'http://127.0.0.1:8000'
export const OWNER_EMAIL = process.env.E2E_OWNER_EMAIL ?? 'owner@example.com'
export const VIEWER_EMAIL = process.env.E2E_VIEWER_EMAIL ?? 'viewer@example.com'
export const VIEWER_URL = 'http://127.0.0.1:5175'
export const SCREENSHOT_DIR = 'screenshots'

export async function openAsOwner(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible()
  await expect(page.getByRole('complementary').getByText(OWNER_EMAIL)).toBeVisible()
}

export async function resetDemo(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Scenarios', exact: true }).click()
  await page.getByRole('button', { name: 'Reset demo data' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Reset demo data' }).click()
  await expect(page.getByText('Demo data reset.')).toBeVisible()
}

export async function runPreset(page: Page, title: string) {
  const article = page.locator('article').filter({ hasText: title }).first()
  await article.getByRole('button', { name: 'Run preset' }).click()
  await expect(article.getByRole('region', { name: 'Actual' })).not.toContainText('Not run in this session.')
  return article
}

export async function axeScan(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  const violations = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    nodes: violation.nodes.map((node) => node.target.join(' ')),
  }))
  expect(violations, `${label} axe violations`).toEqual([])
}

export async function tamperLatestAuditEntry(request: APIRequestContext): Promise<number> {
  const host = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080'
  const base = `http://${host}/v1/projects/agentupi-hack/databases/(default)/documents`
  const headers = { Authorization: 'Bearer owner' }
  const listed = await request.get(`${base}/audit`, { headers })
  expect(listed.ok()).toBeTruthy()
  const payload = (await listed.json()) as { documents?: Array<{ name: string }> }
  const documents = payload.documents ?? []
  expect(documents.length).toBeGreaterThan(0)
  const latest = documents
    .map((document) => {
      const id = document.name.split('/').pop() ?? '0'
      return { id, seq: Number(id) }
    })
    .sort((a, b) => b.seq - a.seq)[0]

  const patched = await request.patch(`${base}/audit/${latest.id}?updateMask.fieldPaths=data`, {
    headers,
    data: { fields: { data: { stringValue: '{"tampered":true}' } } },
  })
  expect(patched.ok()).toBeTruthy()
  return latest.seq
}
