import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderToStaticMarkup } from 'react-dom/server'
import RootLayout, { metadata } from '@/app/layout'
import { Shell } from '@/components/shell'
import { Ticket } from '@/components/ticket'
import { useWorkspace } from '@/lib/workspace'
import { account, alert, layout, status } from '../support/fixtures'
import { navigation } from '../support/navigation'
import { offline, pending, refuse, server } from '../support/server'

let workspace: ReturnType<typeof useWorkspace>
function Page() {
  workspace = useWorkspace()
  return (
    <main>
      <input aria-label="Somewhere to type" />
    </main>
  )
}
async function open() {
  const view = render(
    <Shell>
      <Page />
    </Shell>,
  )
  await screen.findByRole('main')
  return { user: userEvent.setup(), ...view }
}
const finder = () => screen.queryByRole('dialog', { name: 'Find a market' })

test('the page is wrapped in the shell', () => {
  const html = renderToStaticMarkup(<RootLayout>Hello</RootLayout>)
  expect(html).toMatch(/<html lang="en-AU">.*<body>/)
  expect(html).toContain('Opening your workspace')
  expect(metadata.title).toBe('Southerly')
})

test('says when the server is not answering yet', async () => {
  server.on('GET /layout', pending)
  server.on('GET /status', refuse(502, 'x'))
  render(<Shell>Page</Shell>)
  expect(await screen.findByText(/not answering yet/, {}, { timeout: 4000 })).toBeVisible()
})

test('shows the account, its figures and where you are', async () => {
  navigation.path = '/alerts'
  await open()
  expect(await screen.findByText('A$100,020.00')).toBeVisible()
  expect(screen.getByText('−A$5.00')).toHaveClass('down')
  expect(screen.getByText('Paper: simulated money')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Alerts' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('link', { name: 'Trade' })).not.toHaveAttribute('aria-current')
  expect(screen.getByText('All systems running')).toBeVisible()
})

test('a real-money account could not be mistaken for paper', async () => {
  server.on('GET /accounts/paper', { ...account, environment: 'ig_live' })
  await open()
  expect(await screen.findByText('IG LIVE: real money')).toBeVisible()
})

test('the clock ticks', async () => {
  await open()
  await screen.findByText(/A[EW][DS]T$/)
  const time = () => screen.getByText(/A[EW][DS]T$/).textContent
  const before = time()
  await waitFor(() => expect(time()).not.toBe(before), { timeout: 2500 })
})

test.each([
  [
    'prices are stale',
    { feed: { ...status.feed, ok: false, outage_since: '2026-01-05T00:00:00Z' } },
    'Paper prices are stale',
  ],
  ['matching has stopped', { worker: { ok: false, last_seen_s: null } }, 'Order matching stopped'],
])('warns when %s', async (_, change, text) => {
  server.on('GET /status', { ...status, ...change })
  await open()
  expect(await screen.findByText(text)).toBeVisible()
})

test('prices that stop block orders, and the bar says since when', async () => {
  const feed = { ...status.feed, ok: false }
  server.on('GET /status', { ...status, feed: { ...feed, outage_since: '2026-01-05T00:00:00Z' } })
  const first = await open()
  expect(await screen.findByText(/Paper prices stopped updating at Mon.*11:00:00/)).toBeVisible()
  first.unmount()
  server.on('GET /status', { ...status, feed })
  await open()
  expect(await screen.findByText(/New orders are blocked/)).toBeVisible()
})

test('warns when the server stops answering', async () => {
  server.on('GET /status', offline)
  await open()
  expect(await screen.findByText('Server not answering', {}, { timeout: 4000 })).toBeVisible()
})

test('the browser saying it is offline stops nothing, and no order waits to send itself', async () => {
  const submit = 'POST /accounts/paper/orders'
  server.on(submit, offline)
  const user = userEvent.setup()
  render(
    <Shell>
      <Ticket />
    </Shell>,
  )
  await user.click(await screen.findByRole('button', { name: 'Review buy order' }))
  const place = screen.getByRole('button', { name: 'Place paper buy order' })
  await waitFor(() => expect(place).toBeEnabled())
  jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  act(() => void window.dispatchEvent(new Event('offline')))
  try {
    const polls = () => server.calls.filter((c) => c.path === '/quotes').length
    const before = polls()
    await waitFor(() => expect(polls()).toBeGreaterThan(before + 1), { timeout: 3500 })
    await user.click(place)
    expect(await screen.findByRole('alert')).toHaveTextContent('may or may not have been placed')
  } finally {
    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    await act(async () => void window.dispatchEvent(new Event('online')))
  }
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)))
  expect(server.sent(submit)).toHaveLength(1)
})

describe('keys', () => {
  test('numbers change screen, B and S start a ticket, and none places an order', async () => {
    await open()
    fireEvent.keyDown(document.body, { key: '4' })
    expect(navigation.push).toHaveBeenLastCalledWith('/lab')
    fireEvent.keyDown(document.body, { key: 'b' })
    expect(workspace.ticket.side).toBe('buy')
    fireEvent.keyDown(document.body, { key: 's' })
    expect(workspace.ticket.side).toBe('sell')
    expect(navigation.push).toHaveBeenLastCalledWith('/')
    fireEvent.keyDown(document.body, { key: 'q' })
    expect(navigation.push).toHaveBeenCalledTimes(3)
    expect(server.calls.filter((c) => c.method !== 'GET')).toEqual([])
  })

  test('do nothing while typing or with a modifier', async () => {
    const { user } = await open()
    await user.type(screen.getByLabelText('Somewhere to type'), 'b/4')
    fireEvent.keyDown(document.body, { key: 's', altKey: true })
    fireEvent.keyDown(window, { key: 'q' })
    expect(finder()).toBeNull()
    expect(navigation.push).not.toHaveBeenCalled()
  })

  test.each([[{ key: '/' }], [{ key: 'K', metaKey: true }], [{ key: 'k', ctrlKey: true }]])(
    '%j opens search',
    async (key) => {
      await open()
      fireEvent.keyDown(document.body, key)
      expect(finder()).toBeVisible()
    },
  )
})

describe('search', () => {
  async function search(text: string) {
    const view = await open()
    await view.user.click(screen.getByRole('button', { name: /Find a market/ }))
    await view.user.type(screen.getByRole('combobox'), text)
    return view
  }
  const chosen = () => screen.getByRole('option', { selected: true })

  test('the arrow keys move within the list and Enter opens the market', async () => {
    const { user } = await search('syn')
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(4))
    await user.keyboard('{ArrowUp}')
    expect(chosen()).toHaveTextContent('SYN:AUX200')
    await user.keyboard('{ArrowDown}')
    expect(chosen()).toHaveTextContent('SYN:GOLD')
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}')
    expect(chosen()).toHaveTextContent('SYN:NOVA')
    await user.keyboard('{Enter}')
    expect(workspace.layout.instrument_id).toBe('SYN:NOVA')
    expect(finder()).toBeNull()
  })

  test('screens can be found and clicked', async () => {
    const { user } = await search('strat')
    await user.click(await screen.findByRole('option', { name: /Strategy Lab/ }))
    expect(navigation.push).toHaveBeenCalledWith('/lab')
    expect(finder()).toBeNull()
  })

  test('says when nothing matches, and Enter then opens nothing', async () => {
    const { user } = await search('zzz')
    expect(await screen.findByText(/Nothing matches “zzz”/)).toBeVisible()
    expect(screen.getByRole('combobox')).not.toHaveAttribute('aria-activedescendant')
    await user.keyboard('{Enter}')
    expect(workspace.layout).toEqual(layout)
    expect(navigation.push).not.toHaveBeenCalled()
  })
})

describe('triggered alerts', () => {
  const fired = { ...alert, triggered_at: '2026-01-05T00:00:00Z', triggered_price: '8101' }

  test('show on every screen until dismissed', async () => {
    server.on('GET /alerts', [fired, { ...fired, id: 'al-2', acknowledged: true }, { ...alert, id: 'al-3' }])
    server.on('POST /alerts/al-1/acknowledge', () => void server.on('GET /alerts', []))
    const { user } = await open()
    const bar = (await screen.findByText(/went above/)).closest('div') as HTMLElement
    await waitFor(() => expect(bar).toHaveTextContent('AUX200 went above 8,100.0. It was 8,101.0 at Mon'))
    expect(screen.getAllByText(/went above/)).toHaveLength(1)
    await user.click(within(bar).getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(screen.queryByText(/went above/)).toBeNull())
  })

  test('open the chart they are about, even for a market no longer listed', async () => {
    server.on('GET /alerts', [{ ...fired, instrument_id: 'SYN:GONE' }])
    const { user } = await open()
    await user.click(await screen.findByRole('button', { name: 'Show chart' }))
    expect(workspace.layout.instrument_id).toBe('SYN:GONE')
    expect(navigation.push).toHaveBeenCalledWith('/')
    expect(screen.getByText(/went above 8,100\.00/)).toBeVisible()
  })
})
