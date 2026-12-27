import { act, screen, waitFor } from '@testing-library/react'
import { ChartPanel } from '@/components/chart'
import { EquityChart } from '@/components/equity'
import type { Drawing } from '@/lib/types'
import { chart, charts, type FakeSeries } from '../support/charts'
import {
  account,
  backtest,
  bars,
  bitcoin,
  fill,
  instruments,
  layout,
  order,
  position,
  quote,
  START,
  status,
} from '../support/fixtures'
import { show, workspace } from '../support/render'
import { offline, pending, refuse, server } from '../support/server'

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const candles = () => chart().series[0] as FakeSeries
const kinds = () =>
  chart()
    .series.slice(1)
    .map((s) => s.kind)
const loaded = (count = 60) =>
  waitFor(() => expect(screen.getByTestId('chart')).toHaveAttribute('data-bars', String(count)))
async function open(saved: Partial<typeof layout> = {}) {
  server.on('GET /layout', { ...layout, ...saved })
  const view = await show(<ChartPanel />)
  await screen.findByRole('heading', { level: 1 })
  return view
}

test('draws the bars, the quote and the latest bar in words', async () => {
  await open()
  await loaded()
  expect(candles().data[0]).toEqual({ time: START, open: 7995, high: 8005, low: 7990, close: 8000 })
  expect(screen.getByText('+0.50% today')).toHaveClass('up')
  expect(screen.getByTestId('quote-age')).toHaveTextContent(
    /Market open\. Synthetic fixture quote, [0-2]s old/,
  )
  expect(screen.getByText(/C 8,590\.0 V 1,059/)).toBeVisible()
  act(() => void chart().fire('crosshair', { time: START }))
  expect(screen.getByText(/C 8,000\.0 V 1,000/)).toBeVisible()
  act(() => void chart().fire('crosshair', {}))
  expect(screen.getByText(/C 8,590\.0/)).toBeVisible()
})

test.each([
  ['SYN:AUX200', 'GET /instruments'],
  ['REF:BTCUSD', 'GET /reference/markets'],
])('while %s is not known the panel says why, and it recovers by itself', async (instrument_id, route) => {
  jest.useFakeTimers({ advanceTimers: true })
  try {
    const known = [...instruments, bitcoin]
    server.on('GET /layout', { ...layout, instrument_id })
    server.on(route, pending)
    const first = await show(<ChartPanel />)
    expect(screen.getByText('Loading chart')).toBeVisible()
    first.unmount()
    server.on(route, refuse(503, 'Starting'))
    await show(<ChartPanel />)
    const trouble = 'Could not load the list of markets. Trying again.'
    expect(await screen.findByText(trouble)).toBeVisible()
    server.on(route, pending)
    await act(() => jest.advanceTimersByTimeAsync(3000))
    expect(screen.getByText(trouble)).toBeVisible()
    server.on(route, known)
    await act(() => jest.advanceTimersByTimeAsync(13_000))
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(instrument_id.slice(4))
  } finally {
    jest.useRealTimers()
  }
})

test('the price buttons start a ticket on that side', async () => {
  const { user } = await open()
  await user.click(await screen.findByRole('button', { name: 'Sell 8,000.0' }))
  expect(workspace.ticket.side).toBe('sell')
  await user.click(button('Buy 8,001.0'))
  expect(workspace.ticket.side).toBe('buy')
})

test('stale prices are labelled', async () => {
  server.on('GET /quotes', [{ ...quote, stale: true, age_s: 31 }])
  await open()
  expect(await screen.findByText(/Stale: Synthetic fixture quote, 3[1-3]s old/)).toHaveClass('warn')
})

describe('when answers stop', () => {
  beforeEach(() => void jest.useFakeTimers({ advanceTimers: true }))
  afterEach(() => void jest.useRealTimers())
  const pass = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms))

  // Real time passes too, more of it on a slow machine, so each age is a range.
  test.each([
    ['SYN:AUX200', 'GET /quotes', 'Market open. Synthetic fixture quote,', 'Stale: Synthetic fixture quote,'],
    ['REF:BTCUSD', 'GET /reference/quotes', 'Live. Coinbase price,', 'Stale: Coinbase price,'],
  ])('the age of %s keeps growing until it is stale', async (instrument_id, route, fresh, stale) => {
    await open({ instrument_id })
    const age = await screen.findByTestId('quote-age')
    expect(age).toHaveTextContent(new RegExp(`${fresh} [0-2]s old`))
    server.on(route, pending)
    await pass(5000)
    expect(age).toHaveTextContent(new RegExp(`${fresh} [4-7]s old`))
    expect(age).not.toHaveClass('warn')
    await pass(5500)
    expect(age).toHaveTextContent(new RegExp(`${stale} 1[0-3]s old`))
    expect(age).toHaveClass('warn')
  })

  test('the limit is the one the server uses', async () => {
    server.on('GET /status', { ...status, feed: { ...status.feed, max_age_s: 4 } })
    await open()
    const age = await screen.findByTestId('quote-age')
    server.on('GET /quotes', pending)
    await pass(6000)
    expect(age).toHaveTextContent(/Stale: Synthetic fixture quote, [5-8]s old/)
  })
})

test('leaving a bar size stops its requests', async () => {
  const { user } = await open()
  await loaded()
  server.on('GET /bars', pending)
  void chart().fire('range', { from: 0 })
  await waitFor(() => expect(server.calls.at(-1)?.query.get('limit')).toBe('3'), { timeout: 2500 })
  await user.click(button('4h'))
  await user.click(button('1D'))
  const bar = (test: (q: URLSearchParams) => boolean) =>
    server.calls.filter((c) => c.path === '/bars' && test(c.query)).at(-1)?.signal.aborted
  await waitFor(() => expect(bar((q) => q.get('tf') === '4h')).toBe(true))
  expect(bar((q) => q.has('before'))).toBe(true)
  expect(bar((q) => q.get('limit') === '3')).toBe(true)
  expect(bar((q) => q.get('tf') === '1D')).toBe(false)
})

test('a new bar is joined to the end and a changed one replaced', async () => {
  const last = bars.at(-1) as (typeof bars)[number]
  const changed = [last[0], last[1], 9000, last[3], 8888, 5] as typeof last
  const next = [last[0] + 3600, 8888, 8900, 8880, 8890, 1] as typeof last
  server.on('GET /bars', ({ query }: any) => ({ bars: query.get('limit') === '3' ? [changed, next] : bars }))
  await open()
  await loaded(61)
  expect(
    candles()
      .data.slice(-2)
      .map((b) => b.close),
  ).toEqual([8888, 8890])
})

test('says when it has no bars yet and when updates stop', async () => {
  server.on('GET /bars', pending)
  const first = await open()
  expect(await screen.findByText('Loading chart')).toBeVisible()
  first.unmount()
  server.on('GET /bars', refuse(503, 'Feed is down'))
  await open()
  expect(await screen.findByText('Chart is not updating')).toBeVisible()
})

test('an empty page of bars changes nothing', async () => {
  server.on('GET /bars', ({ query }: any) => ({ bars: query.get('limit') === '3' ? [] : bars }))
  await open()
  await loaded()
  await waitFor(() => expect(server.calls.some((c) => c.query.get('limit') === '3')).toBe(true))
  await loaded()
})

test('scrolling back loads older bars once, and a failure can be retried', async () => {
  await open()
  await loaded()
  const older = Array.from({ length: 5 }, (_, i) => [START - (5 - i) * 3600, 1, 2, 0, 1, 1])
  const asked = () => server.calls.filter((c) => c.query.has('before'))
  await act(() => chart().fire('range', null))
  await act(() => chart().fire('range', { from: 21 }))
  expect(asked()).toHaveLength(0)

  server.on('GET /bars', offline)
  await act(() => chart().fire('range', { from: 3 }))
  server.on('GET /bars', ({ query }: any) => ({ bars: query.has('before') ? older : bars.slice(-3) }))
  await act(() => Promise.all([chart().fire('range', { from: 3 }), chart().fire('range', { from: 2 })]))
  await loaded(65)
  expect(asked().map((c) => c.query.get('before'))).toEqual([String(START), String(START)])
})

test('changing the bar size starts a fresh chart, and late answers do not touch the old one', async () => {
  const { user } = await open()
  await loaded()
  const old = chart()
  let finish: (value: unknown) => void = () => {}
  server.on('GET /bars', ({ query }: any) =>
    query.has('before') ? new Promise((resolve) => (finish = resolve)) : { bars },
  )
  void old.fire('range', { from: 0 })
  await user.click(button('1D'))
  await act(async () => finish({ bars: [[1, 1, 1, 1, 1, 1]] }))
  await loaded()
  expect(old.removed).toBe(true)
  expect(charts).toHaveLength(2)
  expect(button('1D')).toHaveAttribute('aria-pressed', 'true')
  // Daily bars are labelled with a date only.
  expect(screen.getByText(/^7 Jan 2026 O/)).toBeVisible()
})

test('indicators are added, drawn and removed', async () => {
  const { user } = await open({ indicators: [] })
  await loaded()
  expect(kinds()).toEqual([])
  for (const name of ['Volume', 'SMA 20', 'EMA 50', 'Bollinger', 'RSI 14']) await user.click(button(name))
  await waitFor(() => expect(kinds()).toEqual(['Histogram', 'Line', 'Line', 'Line', 'Line', 'Line']))
  expect(
    chart()
      .series.slice(1)
      .map((s) => s.data.length),
  ).toEqual([60, 41, 11, 41, 41, 46])
  expect(
    chart()
      .series.at(-1)
      ?.lines.map((l) => l.price),
  ).toEqual([30, 70])
  expect(chart().heights[1]).toBe(90)
  expect(screen.getByText('Bollinger 20, 2')).toBeVisible()
  await user.click(button('Bollinger'))
  await waitFor(() => expect(kinds()).toHaveLength(4))
  expect(workspace.layout.indicators).toEqual(['volume', 'sma20', 'ema50', 'rsi'])
})

test('a market without volume says so', async () => {
  server.on('GET /bars', { bars: bars.map((b) => [...b.slice(0, 5), null]) })
  await open({ instrument_id: 'SYN:AUDUSD' })
  await loaded()
  expect(button('Volume')).toBeDisabled()
  expect(button('Volume')).toHaveAttribute('title', 'This market has no volume data')
  expect(kinds()).toEqual(['Line'])
  expect(screen.queryByText(/ V /)).toBeNull()
})

test('missing volume in one bar is drawn as zero', async () => {
  server.on('GET /bars', { bars: bars.map((b) => [...b.slice(0, 5), null]) })
  await open({ indicators: ['volume'] })
  await loaded()
  expect(chart().series[1]?.data[0]).toEqual({ time: START, value: 0 })
})

test('shows the position, its exits, working orders and a mark for each fill', async () => {
  server.on('GET /accounts/paper', { ...account, positions: [position] })
  server.on('GET /accounts/paper/orders', [
    order,
    { ...order, id: 'o2', price: null },
    { ...order, id: 'o3', status: 'filled' },
    { ...order, id: 'o4', instrument_id: 'SYN:GOLD' },
  ])
  server.on('GET /accounts/paper/fills', [
    { ...fill, id: 'f2', side: 'sell', at: '2026-01-05T04:10:00Z' },
    fill,
    { ...fill, id: 'f3', at: '2020-01-01T00:00:00Z' },
    { ...fill, id: 'f4', instrument_id: 'SYN:GOLD' },
  ])
  await open()
  await loaded()
  await waitFor(() =>
    expect(candles().lines.map((l) => [l.title, l.price])).toEqual([
      ['Long 2', 7990],
      ['Stop', 7900],
      ['Target', 8200],
      ['buy 1 limit', 7950],
      ['buy 1 limit', 0],
    ]),
  )
  // Each mark sits on the bar its fill happened in, oldest first. Older than the chart, or elsewhere: left out.
  await waitFor(() =>
    expect(candles().markers.map((m) => [m.time - START, m.text, m.position])).toEqual([
      [2 * 3600, 'B 2', 'belowBar'],
      [4 * 3600, 'S 2', 'aboveBar'],
    ]),
  )
  server.on('GET /accounts/paper', {
    ...account,
    positions: [{ ...position, side: 'sell', stop: null, target: null }],
  })
  await waitFor(() => expect(chart().line('Short 2')).toBeDefined(), { timeout: 2500 })
  expect(chart().line('Stop')).toBeUndefined()
})

describe('drawing', () => {
  const drawn = () => workspace.layout.drawings['SYN:AUX200'] as Drawing[]
  const click = (event: any) => act(async () => void (await chart().fire('click', event)))

  test('a level is rounded to the market’s tick and can be removed', async () => {
    const { user } = await open()
    await loaded()
    await user.click(button('Draw level'))
    expect(screen.getByText('Click a price')).toBeVisible()
    await click({ time: START })
    await click({ time: START, point: { y: -1 } })
    expect(drawn()).toBeUndefined()
    await click({ time: START, point: { y: 1899.96 } })
    expect(drawn()).toEqual([{ id: expect.any(String), kind: 'level', points: [[START, '8100.0']] }])
    expect(candles().lines.map((l) => l.price)).toContain(8100)
    expect(screen.queryByText('Click a price')).toBeNull()
    await user.click(button('Remove last drawing'))
    expect(drawn()).toEqual([])
    expect(candles().lines).toEqual([])
  })

  test('a level can be drawn in the empty space after the last bar', async () => {
    const { user } = await open()
    await loaded()
    await user.click(button('Draw level'))
    await click({ point: { y: 2000 } })
    expect(Math.abs((drawn()[0]?.points[0]?.[0] ?? 0) - Date.now() / 1000)).toBeLessThan(5)
  })

  test('a trendline needs two different bars and is stored left to right', async () => {
    const { user } = await open()
    await loaded()
    await user.click(button('Draw trendline'))
    expect(screen.getByText('Click the start, then the end')).toBeVisible()
    await click({ point: { y: 2000 } }) // no bar there
    await click({ time: START + 7200, point: { y: 1900 } })
    await click({ time: START + 7200, point: { y: 1950 } })
    expect(drawn()).toBeUndefined()
    await click({ time: START, point: { y: 2000 } })
    expect(drawn()[0]?.points).toEqual([
      [START, '8000.0'],
      [START + 7200, '8050.0'],
    ])
    const line = chart().series.at(-1)
    expect(line?.data).toEqual([
      { time: START, value: 8000 },
      { time: START + 7200, value: 8050 },
    ])
    await user.click(button('Remove last drawing'))
    expect(chart().series).not.toContain(line)
  })

  test('a tool can be put away, and leaving mid-drawing is safe', async () => {
    const { user, unmount } = await open({
      drawings: {
        'SYN:AUX200': [
          { id: 'a', kind: 'level', points: [[START, '8000']] },
          {
            id: 'b',
            kind: 'trend',
            points: [
              [START, '8000'],
              [START + 3600, '8010'],
            ],
          },
        ],
      },
    })
    await loaded()
    for (const name of ['Draw level', 'Draw trendline']) {
      await user.click(button(name))
      expect(button(name)).toHaveAttribute('aria-pressed', 'true')
      await user.click(button(name))
      expect(button(name)).toHaveAttribute('aria-pressed', 'false')
    }
    expect(chart().click.size).toBe(0)
    await user.click(button('Draw level'))
    // The fake throws if anything touches the chart after it is removed.
    unmount()
    expect(charts.every((c) => c.removed)).toBe(true)
  })
})

describe('equity chart', () => {
  const equity = backtest.equity as NonNullable<typeof backtest.equity>

  test('draws strategy, benchmark and drawdown, and reads out one point', async () => {
    const { unmount } = await show(<EquityChart equity={equity} />)
    const [benchmark, strategy, drawdown] = chart().series
    expect(benchmark?.data.map((p) => p.value)).toEqual([100_000, 95_000, 95_000])
    expect(strategy?.data.map((p) => p.value)).toEqual([100_000, 120_000, 110_000])
    // The peak so far was 120,000.
    expect(drawdown?.data.map((p) => p.value)).toEqual([0, 0, 110 / 120 - 1])
    expect(strategy?.options.priceFormat.formatter(1234.5)).toBe('A$1,235')
    expect(drawdown?.options.priceFormat.formatter(-0.083)).toBe('−8.3%')
    expect(chart().fitted).toBe(true)
    expect(screen.getByText('A$110,000.00')).toBeVisible()
    act(() => void chart().fire('crosshair', { time: START + 86400 }))
    expect(screen.getByText('A$120,000.00')).toBeVisible()
    act(() => void chart().fire('crosshair', {}))
    expect(screen.getByText('−8.3%')).toBeVisible()
    unmount()
    expect(charts[0]?.removed).toBe(true)
  })

  test('an empty curve has nothing to read out', async () => {
    await show(<EquityChart equity={[]} />)
    expect(screen.queryByText('Strategy')).toBeNull()
  })
})
