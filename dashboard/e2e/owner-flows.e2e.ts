import { mkdirSync } from 'node:fs'

import { expect, test } from '@playwright/test'

import {
  API_URL,
  SCREENSHOT_DIR,
  VIEWER_EMAIL,
  VIEWER_URL,
  axeScan,
  openAsOwner,
  resetDemo,
  runPreset,
  tamperLatestAuditEntry,
} from './helpers'

mkdirSync(SCREENSHOT_DIR, { recursive: true })

const ownerScreens = [
  ['/', 'Overview', 'overview'],
  ['/approvals', 'Approvals', 'approvals'],
  ['/payments', 'Payments and ledger', 'payments'],
  ['/policy', 'Policy', 'policy'],
  ['/agents', 'Agents', 'agents'],
  ['/audit', 'Audit', 'audit'],
  ['/scenarios', 'Scenarios', 'scenarios'],
  ['/top-up', 'Top-up', 'top-up'],
] as const

test('axe reports no violations on every owner screen', async ({ page }) => {
  await openAsOwner(page)
  for (const [route, heading, name] of ownerScreens) {
    await page.goto(`/#${route}`)
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
    await page.waitForTimeout(400)
    await axeScan(page, name)
    await page.screenshot({ path: `${SCREENSHOT_DIR}/${name}.png` })
  }

  await page.getByRole('complementary').getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Owner sign-in', level: 1 })).toBeVisible()
  await axeScan(page, 'sign-in')
  await page.screenshot({ path: `${SCREENSHOT_DIR}/sign-in.png` })
})

test('agent token is rejected by owner dashboard routes', async ({ page, request }) => {
  await openAsOwner(page)
  await page.getByRole('link', { name: 'Agents', exact: true }).click()
  await page.getByLabel('Agent name').fill('Rejection Check')
  await page.getByRole('button', { name: 'Create agent' }).click()
  const dialog = page.getByRole('dialog', { name: 'Agent token for Rejection Check' })
  await expect(dialog).toBeVisible()
  const token = (await dialog.locator('code').textContent())?.trim()
  expect(token).toMatch(/^agt_/)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()

  const response = await request.get(`${API_URL}/owner/overview`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(response.status()).toBe(401)
  expect((await response.json()).error.code).toBe('UNAUTHENTICATED')
})

test('simulated payment page is accessible', async ({ page }) => {
  await openAsOwner(page)
  await page.getByRole('link', { name: 'Top-up', exact: true }).click()
  await page.getByRole('button', { name: /₹500\.00/ }).click()
  await page.getByRole('button', { name: 'Generate payment QR' }).click()
  const simLink = page.getByRole('link', { name: 'Open simulated payment page' })
  await expect(simLink).toBeVisible()
  const simUrl = await simLink.getAttribute('href')
  const simPage = await page.context().newPage()
  await simPage.goto(simUrl as string)
  await expect(simPage.getByRole('heading', { name: 'Simulated payment', level: 1 })).toBeVisible()
  await axeScan(simPage, 'sim-pay')
  await simPage.screenshot({ path: `${SCREENSHOT_DIR}/sim-pay.png` })
  await simPage.close()
})

test('non-owner sees access denied', async ({ page }) => {
  await page.goto(VIEWER_URL)
  await expect(page.getByRole('heading', { name: 'Access denied', level: 1 })).toBeVisible()
  await expect(page.getByText(VIEWER_EMAIL)).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0)
  await axeScan(page, 'access-denied')
  await page.screenshot({ path: `${SCREENSHOT_DIR}/access-denied.png` })
})

test('presets, step-up approval, freeze, audit verify and tamper', async ({ page, request }) => {
  await openAsOwner(page)
  await resetDemo(page)

  let card = await runPreset(page, '1. Small payment')
  await expect(card.getByRole('region', { name: 'Actual' })).toContainText('Settled')

  card = await runPreset(page, '2. Approval required')
  await expect(card.getByRole('region', { name: 'Actual' })).toContainText('Pending approval')

  await page.getByRole('link', { name: /^Approvals/ }).click()
  const approval = page
    .locator('article')
    .filter({ hasText: 'grocer.mart@oksim' })
    .filter({ hasText: '420.00' })
    .first()
  await expect(approval).toBeVisible()
  await approval.getByRole('button', { name: 'Approve', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Approve payment', exact: true }).click()
  await expect(page.getByText('Payment approved. Status: SETTLED.')).toBeVisible()

  await page.getByRole('link', { name: 'Scenarios', exact: true }).click()
  card = await runPreset(page, '3. Overspend and unknown payee')
  const blocked = card.getByRole('region', { name: 'Actual' })
  await expect(blocked).toContainText('Blocked')
  await expect(blocked).toContainText('PAYEE_NOT_ALLOWLISTED')

  await page.getByRole('button', { name: 'Freeze', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Freeze vault', exact: true }).click()
  await expect(page.getByText('Vault frozen', { exact: true }).first()).toBeVisible()

  await page.getByRole('link', { name: 'Scenarios', exact: true }).click()
  card = await runPreset(page, '8. Frozen vault')
  await expect(card.getByRole('region', { name: 'Actual' })).toContainText('VAULT_FROZEN')

  await page.getByRole('link', { name: 'Audit', exact: true }).click()
  await page.getByRole('button', { name: 'Verify now' }).click()
  await expect(page.getByText('Chain verified', { exact: true })).toBeVisible()

  const tamperedSeq = await tamperLatestAuditEntry(request)
  await page.getByRole('button', { name: 'Verify now' }).click()
  await expect(page.getByText('Verification failed', { exact: true })).toBeVisible()
  await expect(page.getByText(`Broken at entry ${tamperedSeq}.`)).toBeVisible()
})
