import { expect, type Page, test } from '@playwright/test'

test.describe.configure({ mode: 'serial' })

const problems: string[] = []
test.beforeEach(({ page }) => {
  problems.length = 0
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => {
    // Refused requests are expected in some tests and appear as network errors.
    if (m.type() === 'error' && !m.text().includes('Failed to load resource')) problems.push(m.text())
  })
})
test.afterEach(() => expect(problems).toEqual([]))

async function openMarket(page: Page, query: string, heading: string) {
  await expect(page.getByRole('main')).toBeVisible()
  await page.keyboard.press('/')
  const search = page.getByRole('dialog', { name: 'Find a market' })
  await search.getByRole('combobox').fill(query)
  await expect(search.getByRole('option').first()).toContainText(heading)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
  await expect
    .poll(async () => Number(await page.getByTestId('chart').getAttribute('data-bars')))
    .toBeGreaterThanOrEqual(500)
}

const ticket = (page: Page) => page.getByRole('region', { name: 'Order ticket' })
const positions = (page: Page) => page.getByRole('table', { name: 'Open positions' })

test('search, chart, buy, see the position, close it', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Paper: simulated money')).toBeVisible()
  await openMarket(page, 'gold', 'GOLD')

  await page.keyboard.press('b')
  await ticket(page).getByLabel('Size (contracts)').fill('2')
  await ticket(page).getByRole('button', { name: 'Review buy order' }).click()
  await expect(ticket(page).getByText('checks passed')).toBeVisible()
  await ticket(page).getByRole('button', { name: 'Place paper buy order' }).click()
  await expect(ticket(page).getByRole('status')).toContainText('Filled')

  const row = positions(page).getByRole('row', { name: /GOLD/ })
  await expect(row).toContainText('Long')
  await row.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('dialog').getByLabel('Size to close').fill('0.5')
  await page.getByRole('dialog').getByRole('button', { name: 'Close 0.5' }).click()
  await expect(row.getByRole('cell').nth(2)).toHaveText('1.5')
  await row.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Close position' }).click()
  await expect(page.getByText('No open positions.')).toBeVisible()
  await page.getByRole('tab', { name: 'Fills' }).click()
  await expect(page.getByRole('table', { name: 'Fills' }).getByRole('row')).toHaveCount(4)
})

test('a key pressed the moment the screen appears is not lost', async ({ page }) => {
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('main')) return
      observer.disconnect()
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    })
    observer.observe(document, { childList: true, subtree: true })
  })
  await page.goto('/')
  await expect(page.getByRole('dialog', { name: 'Find a market' })).toBeVisible()
})

test('a lost response cannot place a second order', async ({ page }) => {
  await page.goto('/')
  await openMarket(page, 'aux', 'AUX200')
  let lost = 0
  await page.route('**/api/accounts/paper/orders', async (route) => {
    if (route.request().method() !== 'POST' || lost) return route.fallback()
    lost++
    await route.fetch() // The server receives it; the browser never hears back.
    await route.abort()
  })
  await ticket(page).getByRole('button', { name: 'Review buy order' }).click()
  await ticket(page).getByRole('button', { name: 'Place paper buy order' }).click()
  await expect(ticket(page).getByRole('alert')).toContainText('may or may not')
  await ticket(page).getByRole('button', { name: 'Check this order' }).click()
  await expect(ticket(page).getByRole('status')).toContainText('Filled')
  await expect(
    positions(page)
      .getByRole('row', { name: /AUX200/ })
      .getByRole('cell')
      .nth(2),
  ).toHaveText('0.1')
})

test('a browser that says it is offline stops no prices, and no order waits to send itself', async ({
  page,
}) => {
  await page.goto('/')
  await openMarket(page, 'aux', 'AUX200')
  // Only what the browser believes. The terminal's server is on this computer and still answers.
  const say = (online: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })
      window.dispatchEvent(new Event(value ? 'online' : 'offline'))
    }, online)
  let sent = 0
  await page.route('**/api/accounts/paper/orders', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent++
    await route.abort()
  })
  await ticket(page).getByRole('button', { name: 'Review buy order' }).click()
  await say(false)
  for (let i = 0; i < 3; i++) await page.waitForResponse('**/api/quotes?*')
  await ticket(page).getByRole('button', { name: 'Place paper buy order' }).click()
  await expect(ticket(page).getByRole('alert')).toContainText('may or may not')
  await say(true)
  await page.waitForTimeout(1000)
  expect(sent).toBe(1)
})

for (const [query, heading, stale] of [
  ['bitcoin', 'BTCUSD', /^Stale: Coinbase price, 1\ds old$/],
  ['aux', 'AUX200', /^Stale: Synthetic fixture quote, 1\ds old$/],
] as const) {
  test(`when answers stop, ${heading} and the watchlist turn stale`, async ({ page }) => {
    await page.goto('/')
    await openMarket(page, query, heading)
    const age = page.getByTestId('quote-age')
    const listed = page
      .getByRole('region', { name: 'Watchlist' })
      .getByRole('button', { name: /Austral 200/ })
    await expect(age).toHaveText(/, \ds old$/)
    await expect(age).not.toHaveClass(/warn/)
    await expect(listed.locator('.warn')).toHaveCount(0)
    await page.route(/\/api\/(reference\/)?quotes\?/, () => {}) // asked, and never answered
    await expect(age).toHaveText(stale, { timeout: 15_000 })
    await expect(age).toHaveClass(/warn/)
    await expect(listed.locator('.warn')).toHaveCount(1)
  })
}

test('limit order: place, edit, cancel', async ({ page }) => {
  await page.goto('/')
  await openMarket(page, 'aux', 'AUX200')
  await ticket(page).getByRole('button', { name: 'Limit', exact: true }).click()
  await ticket(page).getByLabel('Limit price').fill('5000')
  await ticket(page).getByRole('button', { name: 'Review buy order' }).click()
  await ticket(page).getByRole('button', { name: 'Place paper buy order' }).click()
  await expect(ticket(page).getByRole('status')).toContainText('Working')

  await page.getByRole('tab', { name: 'Working orders (1)' }).click()
  const row = page.getByRole('table', { name: 'Working orders' }).getByRole('row', { name: /AUX200/ })
  await row.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('dialog').getByLabel('Price').fill('5100')
  await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click()
  await expect(row).toContainText('5,100.0')
  await row.getByRole('button', { name: 'Cancel order' }).click()
  await expect(page.getByText('No working orders.')).toBeVisible()
})

test('an order over the limit says why and cannot be placed', async ({ page }) => {
  await page.goto('/')
  await openMarket(page, 'aux', 'AUX200')
  await ticket(page).getByLabel('Size (contracts)').fill('50')
  await expect(ticket(page).getByLabel('Why this order would be refused')).toContainText(
    'over the A$50,000 limit',
  )
  await ticket(page).getByRole('button', { name: 'Review buy order' }).click()
  await expect(ticket(page).getByRole('button', { name: 'Place paper buy order' })).toBeDisabled()
})

test('switching markets quickly leaves no broken chart behind', async ({ page }) => {
  await page.goto('/')
  await openMarket(page, 'aux', 'AUX200') // has a position line and a fill marker to clean up
  const list = page.getByRole('region', { name: 'Watchlist' })
  for (let i = 0; i < 6; i++) {
    for (const name of ['Synthetic Gold', 'Austral 200']) {
      await list.getByRole('button', { name }).click()
      await page.waitForTimeout(80)
    }
  }
  await expect(page.getByRole('heading', { level: 1, name: 'AUX200' })).toBeVisible()
})

test('model draft goes through the ticket', async ({ page }) => {
  await page.goto('/')
  await openMarket(page, 'crude', 'CRUDE')
  await ticket(page).getByRole('tab', { name: 'Ask a model' }).click()
  await ticket(page)
    .getByLabel(/What should it draft/)
    .fill('sell 3')
  await ticket(page).getByRole('button', { name: 'Draft an order' }).click()
  await expect(ticket(page).getByRole('article').first()).toContainText('Sell 3 market')
  await expect(positions(page).getByRole('row', { name: /CRUDE/ })).toHaveCount(0)
  await ticket(page).getByRole('button', { name: 'Open in ticket' }).click()
  await expect(ticket(page).getByLabel('Size (contracts)')).toHaveValue('3')
  await ticket(page).getByRole('button', { name: 'Review sell order' }).click()
  await ticket(page).getByRole('button', { name: 'Place paper sell order' }).click()
  await expect(ticket(page).getByRole('status')).toContainText('Filled')
  await expect(positions(page).getByRole('row', { name: /CRUDE/ })).toContainText('Short')
})

test('frozen prices block orders until restored', async ({ page }) => {
  await page.goto('/connections')
  await page.getByRole('button', { name: 'Freeze prices' }).click()
  await expect(page.getByText('New orders are blocked')).toBeVisible()
  await page.getByRole('link', { name: 'Trade', exact: true }).click()
  await expect(ticket(page).getByLabel('Why this order would be refused')).toContainText('Quote is', {
    timeout: 20_000,
  })
  await page.getByRole('link', { name: 'Connections', exact: true }).click()
  await page.getByRole('button', { name: 'Restore prices' }).click()
  await expect(page.getByText('New orders are blocked')).toBeHidden()
})

test('run two backtests and compare them', async ({ page }) => {
  await page.goto('/lab')
  const form = page.getByRole('form', { name: 'New backtest' })
  const result = page.getByRole('region', { name: 'Backtest result' })
  await form.getByRole('button', { name: 'Run backtest' }).click()
  await expect(result).toContainText('Moving average cross on AUX200', { timeout: 15_000 })
  await expect(result.getByText('Total return')).toBeVisible({ timeout: 15_000 })
  await form.getByLabel('Strategy', { exact: false }).first().selectOption('channel_breakout')
  await form.getByRole('button', { name: 'Run backtest' }).click()
  await expect(result).toContainText('Channel breakout on AUX200')
  await expect(result.getByText('Total return')).toBeVisible({ timeout: 15_000 })
  await expect(
    page.getByRole('region', { name: 'Compare runs' }).getByRole('button', { name: 'Open' }),
  ).toHaveCount(2)
  const download = page.waitForEvent('download')
  await result.getByRole('link', { name: 'Download trades (CSV)' }).click()
  expect((await download).suggestedFilename()).toMatch(/^backtest-.*-trades\.csv$/)
})

test('drawings, timeframe and watchlist survive a reload', async ({ page }) => {
  await page.goto('/')
  await openMarket(page, 'nova', 'NOVA')
  await page.getByRole('button', { name: '1D', exact: true }).click()
  await page.getByRole('button', { name: 'RSI 14' }).click()
  await expect(page.getByTestId('chart')).toHaveAttribute('data-bars', '500')
  const box = await page.getByTestId('chart').boundingBox()
  await page.getByRole('button', { name: 'Draw level' }).click()
  // Just left of the price axis, in the empty space after the last bar.
  await page.getByTestId('chart').click({ position: { x: (box?.width ?? 0) - 75, y: 120 } })
  await expect(page.getByRole('button', { name: 'Remove last drawing' })).toBeVisible()
  await page.getByRole('button', { name: 'Add NOVA' }).click()
  await expect(page.getByRole('button', { name: 'Remove NOVA' })).toBeVisible()
  await page.waitForTimeout(700) // the layout saves shortly after the last change
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'NOVA' })).toBeVisible()
  await expect(page.getByRole('button', { name: '1D', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'RSI 14' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Remove last drawing' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove NOVA' })).toBeVisible()
})

test('real markets show live and end-of-day prices, and cannot be traded', async ({ page }) => {
  await page.goto('/')
  await openMarket(page, 'bitcoin', 'BTCUSD')
  await expect(page.getByTestId('quote-age')).toHaveText(/^Live\. Coinbase price, \ds old$/)
  await expect(page.getByRole('button', { name: /^(Buy|Sell)/ })).toHaveCount(0)
  await expect(ticket(page)).toContainText('BTCUSD is view only')
  await page.keyboard.press('b')
  await expect(ticket(page).getByRole('button', { name: /Review/ })).toHaveCount(0)
  await page.getByRole('button', { name: '4h', exact: true }).click()
  await expect
    .poll(async () => Number(await page.getByTestId('chart').getAttribute('data-bars')))
    .toBeGreaterThanOrEqual(500)

  const list = page.getByRole('region', { name: 'Watchlist' })
  await list.getByRole('combobox', { name: 'Watchlist' }).selectOption('Real markets')
  await list.getByRole('button', { name: /Dow Jones/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'DJIA' })).toBeVisible()
  await expect(page.getByTestId('quote-age')).toContainText('End of day. S&P Dow Jones via FRED close of')
  await expect(page.getByRole('button', { name: '1D', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: '4h', exact: true })).toBeDisabled()
  await expect
    .poll(async () => Number(await page.getByTestId('chart').getAttribute('data-bars')))
    .toBeGreaterThan(300)

  const refused = await page.evaluate(async () => {
    const terms = { instrument_id: 'REF:DJIA', side: 'buy', size: '1' }
    const body = JSON.stringify({ client_order_id: crypto.randomUUID(), terms })
    const headers = { 'Content-Type': 'application/json' }
    return (await fetch('/api/accounts/paper/orders', { method: 'POST', headers, body })).status
  })
  expect(refused).toBe(422)
  // Back to a market that can be dealt on, for the tests that follow.
  await openMarket(page, 'aux', 'AUX200')
  await page.waitForTimeout(700)
})

test('alerts, limits and the order trace', async ({ page }) => {
  await page.goto('/alerts')
  await page.getByLabel('Level').fill('99999')
  await page.getByRole('button', { name: 'Create alert' }).click()
  await expect(page.getByRole('table', { name: 'Price alerts' })).toContainText('Watching')

  await page.goto('/portfolio')
  await page
    .getByRole('table', { name: 'Order history' })
    .getByRole('button', { name: 'Trace' })
    .first()
    .click()
  await expect(page.getByRole('region', { name: 'Order trace' })).toContainText('filled by simulator')
  await page.getByLabel('Largest single order (A$)').fill('100')
  await page.getByRole('button', { name: 'Save limits' }).click()
  await expect(page.getByText('Limits saved.')).toBeVisible()
  await page.goto('/')
  await expect(ticket(page).getByLabel('Why this order would be refused')).toContainText(
    'over the A$100 limit',
  )
})

for (const width of [1440, 900, 390]) {
  test(`every screen fits at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    for (const path of ['/', '/portfolio', '/alerts', '/lab', '/connections']) {
      await page.goto(path)
      await expect(page.getByRole('main')).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      expect(overflow, path).toBeLessThanOrEqual(0)
    }
    await page.goto('/')
    await expect(page.getByTestId('quote-age')).toBeVisible()
    const spill = await page.getByTestId('chart').evaluate((canvas) => {
      const panel = canvas.closest('section') as HTMLElement
      return canvas.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom
    })
    expect(spill, 'the chart stays inside its panel').toBeLessThanOrEqual(1)
  })
}
