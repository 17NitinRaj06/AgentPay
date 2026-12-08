import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

const API_URL = 'http://127.0.0.1:8000'
const OWNER_EMAIL = process.env.E2E_OWNER_EMAIL ?? 'owner@example.com'

async function openAsOwner(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible()
  await expect(page.getByRole('complementary').getByText(OWNER_EMAIL)).toBeVisible()
}

async function resetDemo(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Scenarios', exact: true }).click()
  await page.getByRole('button', { name: 'Reset demo data' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Reset demo data' }).click()
  await expect(page.getByText('Demo data reset.')).toBeVisible()
}

test('owner tops up, pays through an agent, approves, and verifies audit', async ({ page, request }) => {
  await openAsOwner(page)
  await resetDemo(page)

  await page.getByRole('link', { name: 'Top-up', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Top-up', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: /₹500\.00/ }).click()
  await page.getByRole('button', { name: 'Generate payment QR' }).click()
  const simLink = page.getByRole('link', { name: 'Open simulated payment page' })
  await expect(simLink).toBeVisible()
  const simUrl = await simLink.getAttribute('href')
  expect(simUrl).toContain('/sim-pay?ref=')
  const simPage = await page.context().newPage()
  await simPage.goto(simUrl as string)
  await expect(simPage.getByRole('heading', { name: 'Simulated payment', level: 1 })).toBeVisible()
  await simPage.getByRole('button', { name: 'Confirm simulated payment' }).click()
  const simResult = simPage.getByRole('status').filter({ hasText: 'Simulated payment confirmed.' })
  await expect(simResult).toBeVisible()
  const utr = (await simResult.locator('dd').first().textContent())?.trim()
  expect(utr).toMatch(/^\d{12}$/)
  await simPage.close()
  await expect(page.getByText('Top-up credited.')).toBeVisible()

  await page.getByRole('link', { name: 'Agents', exact: true }).click()
  await page.getByLabel('Agent name').fill('E2E Agent')
  await page.getByRole('button', { name: 'Create agent' }).click()
  const tokenDialog = page.getByRole('dialog', { name: 'Agent token for E2E Agent' })
  await expect(tokenDialog).toBeVisible()
  const token = (await tokenDialog.locator('code').textContent())?.trim()
  expect(token).toMatch(/^agt_/)
  await tokenDialog.getByRole('button', { name: 'Done' }).click()
  await expect(tokenDialog).toBeHidden()

  const paymentResponse = await request.post(`${API_URL}/v1/payments`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      payee_vpa: 'grocer.mart@oksim',
      amount_inr: 420,
      category: 'groceries',
      note: 'E2E weekly groceries',
      idempotency_key: randomUUID(),
      intent: {
        instruction: 'Pay 420 to grocer.mart@oksim',
        reason: 'E2E owner test',
      },
    },
  })
  expect(paymentResponse.ok()).toBeTruthy()
  const payment = (await paymentResponse.json()) as { payment_id: string; status: string }
  expect(payment.status).toBe('PENDING_APPROVAL')

  await page.getByRole('link', { name: /^Approvals/ }).click()
  const card = page
    .locator('article')
    .filter({ hasText: 'grocer.mart@oksim' })
    .filter({ hasText: '420.00' })
    .first()
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'Approve', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Approve payment', exact: true }).click()
  await expect(page.getByText('Payment approved. Status: SETTLED.')).toBeVisible()

  await page.getByRole('link', { name: 'Audit', exact: true }).click()
  await page.getByRole('button', { name: 'Verify now' }).click()
  await expect(page.getByText('Chain verified', { exact: true })).toBeVisible()
  await expect(page.getByText('No mismatch reported by the Core.')).toBeVisible()
})

test('agent token is not persisted after the dialog closes', async ({ page }) => {
  const consoleMessages: string[] = []
  page.on('console', (message) => consoleMessages.push(message.text()))
  page.on('pageerror', (error) => consoleMessages.push(String(error)))

  await openAsOwner(page)
  await page.getByRole('link', { name: 'Agents', exact: true }).click()
  await page.getByLabel('Agent name').fill('Token Persistence Check')
  await page.getByRole('button', { name: 'Create agent' }).click()

  const dialog = page.getByRole('dialog', { name: 'Agent token for Token Persistence Check' })
  await expect(dialog).toBeVisible()
  const token = (await dialog.locator('code').textContent())?.trim()
  expect(token).toMatch(/^agt_/)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()
  await page.waitForTimeout(300)

  const persisted = await page.evaluate((secret) => {
    const storage = { ...localStorage, ...sessionStorage }
    return {
      inDom: document.body.textContent?.includes(secret) ?? false,
      inStorage: Object.values(storage).some((value) => value.includes(secret)),
      inUrl: window.location.href.includes(secret),
      inCookies: document.cookie.includes(secret),
      inWindowName: window.name.includes(secret),
    }
  }, token as string)

  expect(persisted).toEqual({
    inDom: false,
    inStorage: false,
    inUrl: false,
    inCookies: false,
    inWindowName: false,
  })
  expect(consoleMessages.join('\n')).not.toContain(token)
})
