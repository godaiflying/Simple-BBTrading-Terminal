import { act, renderHook, screen, waitFor, within } from '@testing-library/react'
import Alerts from '@/app/alerts/page'
import { ChartPanel } from '@/components/chart'
import { DraftPanel } from '@/components/draft'
import { Search } from '@/components/search'
import { Ticket } from '@/components/ticket'
import { Watchlist } from '@/components/watchlist'
import { useQuotes, useReferenceQuotes } from '@/lib/data'
import type { ReferenceQuote } from '@/lib/types'
import { chart, type FakeSeries } from '../support/charts'
import { bars, bitcoinQuote, layout, nasdaqQuote, START } from '../support/fixtures'
import { Providers, show, workspace } from '../support/render'
import { pending, refuse, server } from '../support/server'

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const main = () => chart().series[0] as FakeSeries
const age = () => screen.findByTestId('quote-age')
const asked = (path: string) => server.calls.filter((c) => c.path === path)
const on = (instrument_id: string, change = {}) =>
  server.on('GET /layout', { ...layout, instrument_id, ...change })
const quoted = (quote: ReferenceQuote, change: Partial<ReferenceQuote>) =>
  server.on('GET /reference/quotes', [{ ...quote, ...change }])

async function open(id: string, change = {}) {
  on(id, change)
  const view = await show(<ChartPanel />)
  await waitFor(() => expect(screen.getByTestId('chart')).toHaveAttribute('data-bars', '60'))
  return view
}

test('each hook asks only for its own kind of market', async () => {
  const ids = ['REF:NDX', 'SYN:GOLD', 'REF:BTCUSD', 'REF:NDX']
  const { result } = renderHook(() => ({ deal: useQuotes(ids), real: useReferenceQuotes(ids) }), {
    wrapper: Providers,
  })
  await waitFor(() => expect(result.current.real.data && result.current.deal.data).toBeDefined())
  expect(asked('/quotes')[0]?.query.get('ids')).toBe('SYN:GOLD')
  expect(asked('/reference/quotes')[0]?.query.get('ids')).toBe('REF:BTCUSD,REF:NDX')
  expect(result.current.real.data?.['REF:NDX']).toEqual({ ...nasdaqQuote, received_at: expect.any(Number) })
  renderHook(() => useReferenceQuotes(['SYN:GOLD']), { wrapper: Providers })
  expect(asked('/reference/quotes')).toHaveLength(1)
})

describe('chart', () => {
  test('a live market shows its source, age and spread, and no way to deal', async () => {
    await open('REF:BTCUSD')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('BTCUSD')
    expect(screen.getByText('View only')).toBeVisible()
    expect(await age()).toHaveTextContent(/Live\. Coinbase price, [0-2]s old/)
    expect(screen.getByText('49,177.70')).toBeVisible()
    expect(screen.getByText('−1.25% in 24 hours')).toHaveClass('down')
    expect(screen.getByText('Bid 49,177.69, ask 49,177.71')).toBeVisible()
    expect(screen.queryByRole('button', { name: /Buy|Sell/ })).toBeNull()
    expect(main().kind).toBe('Candlestick')
    expect(main().data[0]).toEqual({ time: START, open: 7995, high: 8005, low: 7990, close: 8000 })
    expect(asked('/bars')).toEqual([])
    expect(asked('/quotes')).toEqual([])
  })

  test('daily closes are a dated line, on the one bar size there is', async () => {
    server.on('GET /reference/bars', { bars: bars.map((b) => [...b.slice(0, 5), null]) })
    const { user } = await open('REF:NDX')
    expect(await age()).toHaveTextContent('End of day. Nasdaq via FRED close of 2 Jan 2026')
    expect(screen.getByText('+0.50% on the day before')).toHaveClass('up')
    expect(screen.queryByText(/Bid/)).toBeNull()
    expect(main().kind).toBe('Line')
    expect(main().data[0]).toEqual({ time: START, value: 8000 })
    // No open, high or low is claimed.
    expect(screen.getByText(/^7 Jan 2026 C 8,590\.00$/)).toBeVisible()
    expect(button('1D')).toHaveAttribute('aria-pressed', 'true')
    expect(button('1h')).toBeDisabled()
    expect(button('1h')).toHaveAttribute('title', 'This market has daily closes only')
    expect(asked('/reference/bars')[0]?.query.get('tf')).toBe('1D')
    // The saved size is still there for the next market.
    act(() => workspace.open('REF:BTCUSD'))
    await waitFor(() => expect(button('1h')).toHaveAttribute('aria-pressed', 'true'))
    await user.click(button('4h'))
    expect(workspace.layout.timeframe).toBe('4h')
  })

  test('older bars come from the same place', async () => {
    await open('REF:BTCUSD')
    await act(() => chart().fire('range', { from: 0 }))
    expect(asked('/reference/bars').at(-1)?.query.get('before')).toBe(String(START))
  })

  test.each([
    [bitcoinQuote, { state: 'stale', age_s: 42.4 }, /Stale: Coinbase price, 4[2-4]s old/],
    [nasdaqQuote, { state: 'stale' }, 'Stale: Nasdaq via FRED close of 2 Jan 2026'],
    [
      bitcoinQuote,
      { state: 'unavailable', message: 'Cannot reach it', price: null, as_of: null, change_pct: null },
      'No price: Cannot reach it',
    ],
  ] as const)('an old or missing price is marked (%#)', async (quote, change, text) => {
    quoted(quote, change)
    await open(quote.instrument_id)
    expect(await age()).toHaveTextContent(text)
    expect(await age()).toHaveClass('warn')
  })

  test('says when prices cannot be read at all, and when there is no change to show', async () => {
    server.on('GET /reference/quotes', refuse(500, 'Broken'))
    const first = await open('REF:BTCUSD')
    expect(await age()).toHaveTextContent('Prices are not updating')
    first.unmount()
    quoted(bitcoinQuote, { change_pct: null })
    await open('REF:BTCUSD')
    expect(await age()).toHaveTextContent('Live.')
    expect(screen.queryByText(/in 24 hours/)).toBeNull()
  })

  test('says nothing about the price until there is an answer', async () => {
    server.on('GET /reference/quotes', [])
    await open('REF:BTCUSD')
    expect(screen.queryByTestId('quote-age')).toBeNull()
  })
})

test('the ticket and the model panel explain instead of offering an order', async () => {
  on('REF:BTCUSD')
  await show(
    <>
      <Ticket />
      <DraftPanel onReview={() => {}} />
    </>,
  )
  expect(screen.getAllByText(/BTCUSD is view only/)).toHaveLength(2)
  expect(screen.queryByRole('button')).toBeNull()
  expect(server.calls.filter((c) => c.method !== 'GET')).toEqual([])
})

test('a new alert starts on a market that can have one', async () => {
  on('REF:BTCUSD')
  await show(<Alerts />)
  await waitFor(() => expect(screen.getByLabelText('Market')).toHaveValue('SYN:AUX200'))
  expect(await screen.findByText(/Now 8,000\.0 bid/)).toBeVisible()
  expect(screen.queryByRole('option', { name: /BTCUSD/ })).toBeNull()
})

describe('watchlist', () => {
  const list = { id: 'wl-1', name: 'Mix', instruments: ['REF:BTCUSD', 'REF:NDX', 'SYN:GOLD'] }
  const row = (name: RegExp) => screen.findByRole('button', { name })

  test('mixes real and paper markets, and dates each close', async () => {
    server.on('GET /watchlists', [list])
    const { user } = await show(<Watchlist />)
    const bitcoin = await row(/Bitcoin/)
    await waitFor(() => expect(bitcoin).toHaveTextContent('BTCUSD49,177.70Bitcoin−1.25%'))
    expect(await row(/Nasdaq/)).toHaveTextContent('NDX28,003.512 Jan close: Nasdaq 100+0.50%')
    await waitFor(async () => expect(await row(/Gold/)).toHaveTextContent('8,000.50'))
    await user.click(bitcoin)
    expect(workspace.layout.instrument_id).toBe('REF:BTCUSD')
  })

  test('marks a stale price and leaves a missing one blank', async () => {
    server.on('GET /watchlists', [list])
    server.on('GET /reference/quotes', [
      { ...bitcoinQuote, state: 'stale' },
      {
        ...nasdaqQuote,
        state: 'unavailable',
        price: null,
        as_of: null,
        change_pct: null,
        change_since: null,
      },
    ])
    await show(<Watchlist />)
    await waitFor(async () => expect(within(await row(/Bitcoin/)).getByText('49,177.70')).toHaveClass('warn'))
    expect(await row(/Nasdaq/)).toHaveTextContent(/^NDX–Nasdaq 100$/)
  })

  test('prices go stale when answers stop, and closes do not', async () => {
    jest.useFakeTimers({ advanceTimers: true })
    try {
      server.on('GET /watchlists', [list])
      await show(<Watchlist />)
      const [bitcoin, gold, nasdaq] = [await row(/Bitcoin/), await row(/Gold/), await row(/Nasdaq/)]
      await waitFor(() => expect(within(bitcoin).getByText('49,177.70')).toBeVisible())
      await waitFor(() => expect(within(gold).getByText('8,000.50')).toBeVisible())
      server.on('GET /quotes', pending)
      server.on('GET /reference/quotes', pending)
      await act(() => jest.advanceTimersByTimeAsync(10_500))
      expect(within(bitcoin).getByText('49,177.70')).toHaveClass('warn')
      expect(within(gold).getByText('8,000.50')).toHaveClass('warn')
      // A close is as old as its date, which only the server judges.
      expect(within(nasdaq).getByText('28,003.51')).not.toHaveClass('warn')
    } finally {
      jest.useRealTimers()
    }
  })

  test('a price kept from the last list is still as fresh as it was', async () => {
    server.on('GET /watchlists', [list, { ...list, id: 'wl-2', instruments: ['REF:BTCUSD'] }])
    await show(<Watchlist />)
    await waitFor(async () => expect(await row(/Bitcoin/)).toHaveTextContent('49,177.70'))
    server.on('GET /reference/quotes', pending)
    act(() => workspace.update({ watchlist_id: 'wl-2' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /Nasdaq/ })).toBeNull())
    expect(within(await row(/Bitcoin/)).getByText('49,177.70')).not.toHaveClass('warn')
  })

  test('prices that stop arriving are marked', async () => {
    server.on('GET /watchlists', [list])
    await show(<Watchlist />)
    await waitFor(async () => expect(await row(/Bitcoin/)).toHaveTextContent('49,177.70'))
    server.on('GET /reference/quotes', refuse(500, 'Broken'))
    await waitFor(
      async () => expect(within(await row(/Bitcoin/)).getByText('49,177.70')).toHaveClass('warn'),
      { timeout: 2500 },
    )
  })
})

test('search finds a real market by name or nickname and opens it', async () => {
  const { user } = await show(<Search onClose={() => {}} />)
  await user.type(screen.getByRole('combobox'), 'tech')
  const option = await screen.findByRole('option', { name: /REF:NDX/ })
  expect(option).toHaveTextContent('Nasdaq 100, real price, view only, USD')
  await user.click(option)
  expect(workspace.layout.instrument_id).toBe('REF:NDX')
})
