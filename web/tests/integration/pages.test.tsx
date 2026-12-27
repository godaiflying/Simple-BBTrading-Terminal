import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import Alerts from '@/app/alerts/page'
import Connections from '@/app/connections/page'
import Lab from '@/app/lab/page'
import Trade from '@/app/page'
import Portfolio from '@/app/portfolio/page'
import type { Backtest, BacktestSummary } from '@/lib/types'
import {
  account,
  alert,
  backtest,
  draft,
  fill,
  limits,
  order,
  position,
  status,
  strategies,
} from '../support/fixtures'
import { show, workspace } from '../support/render'
import { pending, refuse, server } from '../support/server'

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const tab = (name: string) => screen.getByRole('tab', { name })

describe('trade', () => {
  test('counts what is open and switches between the tables', async () => {
    server.on('GET /accounts/paper', { ...account, positions: [position] })
    server.on('GET /accounts/paper/orders', [order, { ...order, id: 'x', status: 'filled' }])
    server.on('GET /accounts/paper/fills', [fill])
    const { user } = await show(<Trade />)
    expect(await screen.findByRole('table', { name: 'Open positions' })).toBeVisible()
    await user.click(await screen.findByRole('tab', { name: 'Working orders (1)' }))
    expect(screen.getByRole('table', { name: 'Working orders' })).toBeVisible()
    await user.click(tab('Fills'))
    expect(await screen.findByRole('table', { name: 'Fills' })).toBeVisible()
    await user.click(tab('Positions (1)'))
    expect(screen.getByRole('table', { name: 'Open positions' })).toBeVisible()
  })

  test('a draft goes from the model to the ticket, and a price button brings the ticket back', async () => {
    server.on('GET /drafts', [draft])
    const { user } = await show(<Trade />)
    await user.click(tab('Ask a model'))
    await user.click(await screen.findByRole('button', { name: 'Open in ticket' }))
    expect(tab('Order ticket')).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByLabelText('Limit price')).toHaveValue('8050')
    await user.click(tab('Ask a model'))
    act(() => workspace.requestTicket({ side: 'buy' }))
    expect(await screen.findByRole('button', { name: 'Review buy order' })).toBeVisible()
    await user.click(tab('Ask a model'))
    await user.click(tab('Order ticket'))
    expect(tab('Order ticket')).toHaveAttribute('aria-selected', 'true')
  })
})

describe('alerts', () => {
  test('create one for another market, then delete it', async () => {
    const made = { ...alert, instrument_id: 'SYN:GOLD', condition: 'below' as const, level: '2400' }
    server.on('POST /alerts', () => {
      server.on('GET /alerts', [made])
      return made
    })
    server.on('DELETE /alerts/al-1', () => void server.on('GET /alerts', []))
    const { user } = await show(<Alerts />)
    expect(await screen.findByText(/Now 8,000\.0 bid, 8,001\.0 ask/)).toBeVisible()
    await user.selectOptions(screen.getByLabelText('Market'), 'SYN:GOLD')
    expect(await screen.findByText(/Now 8,000\.00 bid/)).toBeVisible()
    await user.selectOptions(screen.getByLabelText('Mid price goes'), 'below')
    await user.type(screen.getByLabelText('Level'), ' 2400 ')
    await user.click(button('Create alert'))
    expect(await screen.findByRole('row', { name: /GOLD below 2,400\.00 Watching/ })).toBeVisible()
    expect(server.sent('POST /alerts')).toEqual([
      { instrument_id: 'SYN:GOLD', condition: 'below', level: '2400' },
    ])
    await user.click(button('Delete'))
    expect(await screen.findByText(/No alerts yet/)).toBeVisible()
  })

  test('shows when one fired, and why one was refused', async () => {
    server.on('GET /alerts', [
      { ...alert, triggered_at: '2026-01-05T00:00:00Z', triggered_price: '8101' },
      { ...alert, id: 'al-2', instrument_id: 'SYN:GONE' },
    ])
    server.on('POST /alerts', refuse(422, 'The price is already above 1'))
    const { user } = await show(<Alerts />)
    expect(await screen.findByText(/Triggered 5 Jan.*at 8,101/)).toBeVisible()
    expect(screen.getByText('above 8,100.00')).toBeVisible()
    await user.type(screen.getByLabelText('Level'), '1')
    await user.click(button('Create alert'))
    expect(await screen.findByText('The price is already above 1')).toBeVisible()
  })
})

describe('connections', () => {
  test('lists each connection by group, with what is missing', async () => {
    await show(<Connections />)
    const broker = await screen.findByRole('row', { name: /ig_demo/ })
    expect(broker).toHaveTextContent('Not connectedA noteSettings: IG_DEMO_API_KEY')
    expect(within(broker).queryByRole('button')).toBeNull()
    expect(screen.getByText('Settings found, not in use')).toBeVisible()
    expect(await screen.findByText(/^Running\. It fills/)).toBeVisible()
  })

  test('a test shows its result, good or bad', async () => {
    const TEST = 'POST /connections/synthetic/test'
    server.on(TEST, { ok: true, message: '4 instruments' })
    const { user } = await show(<Connections />)
    await user.click(await screen.findByRole('button', { name: 'Test' }))
    expect(await screen.findByText('4 instruments')).toHaveClass('up')
    server.on(TEST, { ok: false, message: 'Too old' })
    await user.click(button('Test'))
    expect(await screen.findByText('Too old')).toHaveClass('down')
    server.on(TEST, refuse(503, 'Feed is down'))
    await user.click(button('Test'))
    expect(await screen.findByText('Feed is down')).toBeVisible()
  })

  test('prices can be frozen and restored', async () => {
    server.on('PUT /simulated-outage', ({ body }: any) => {
      server.on('GET /status', { ...status, feed: { ...status.feed, ok: !body.active } })
      return body
    })
    const { user } = await show(<Connections />)
    await waitFor(() => expect(button('Freeze prices')).toBeEnabled())
    await user.click(button('Freeze prices'))
    await user.click(await screen.findByRole('button', { name: 'Restore prices' }))
    await screen.findByRole('button', { name: 'Freeze prices' })
    expect(server.sent('PUT /simulated-outage')).toEqual([{ active: true }, { active: false }])
    server.on('PUT /simulated-outage', refuse(500, 'Broken'))
    await user.click(button('Freeze prices'))
    expect(await screen.findByText('Broken')).toBeVisible()
  })

  test('does not claim the worker runs before it knows', async () => {
    server.on('GET /status', pending)
    server.on('GET /connections', pending)
    await show(<Connections />)
    expect(screen.getByText(/^Not running\./)).toBeVisible()
    expect(screen.getByText(/After 10 seconds/)).toBeVisible()
    expect(button('Freeze prices')).toBeDisabled()
  })
})

describe('portfolio', () => {
  const LIMITS = '/accounts/paper/risk-limits'

  test('shows the money, and traces one order at a time', async () => {
    server.on('GET /accounts/paper/orders', [order])
    server.on('GET /accounts/paper/activity', [
      {
        id: 2,
        at: '2026-01-05T01:00:01Z',
        actor: 'risk',
        kind: 'order.submitted',
        order_id: 'ord-1',
        detail: {},
      },
      {
        id: 1,
        at: '2026-01-05T01:00:00Z',
        actor: 'user',
        kind: 'order.received',
        order_id: 'ord-1',
        detail: { a: 1 },
      },
    ])
    const { user } = await show(<Portfolio />)
    expect(await screen.findByText('−A$12.50')).toHaveClass('down')
    expect(screen.getByText('A$3.00')).toBeVisible()
    expect(screen.getByRole('link', { name: /Export activity/ })).toHaveAttribute(
      'href',
      '/api/accounts/paper/activity.csv',
    )
    await user.click(await screen.findByRole('button', { name: 'Trace' }))
    const trace = screen.getByRole('region', { name: 'Order trace' })
    await waitFor(() => expect(trace).toHaveTextContent(/received by user.*submitted by risk.*Order ord-1/))
    expect(server.calls.find((c) => c.path.endsWith('/activity'))?.query.get('order_id')).toBe('ord-1')
    await user.click(button('Trace'))
    expect(screen.queryByRole('region', { name: 'Order trace' })).toBeNull()
  })

  test('limits are saved as typed; every market ticked means no restriction', async () => {
    server.on(`PUT ${LIMITS}`, ({ body }: any) => body)
    const { user } = await show(<Portfolio />)
    const largest = await screen.findByLabelText('Largest single order (A$)')
    await screen.findByLabelText('GOLD')
    await user.clear(largest)
    await user.type(largest, '100')
    await user.click(button('Save limits'))
    expect(await screen.findByText(/Limits saved/)).toBeVisible()
    expect(server.sent(`PUT ${LIMITS}`)[0]).toEqual({ ...limits, max_order_notional: '100' })
    await user.click(screen.getByLabelText('GOLD'))
    fireEvent.change(screen.getByLabelText('Trade from (Sydney)'), { target: { value: '09:00' } })
    fireEvent.change(screen.getByLabelText('Trade until'), { target: { value: '17:00' } })
    await user.click(button('Save limits'))
    await waitFor(() => expect(server.sent(`PUT ${LIMITS}`)).toHaveLength(2))
    expect(server.sent(`PUT ${LIMITS}`)[1]).toMatchObject({
      permitted_instruments: ['SYN:AUX200', 'SYN:AUDUSD', 'SYN:NOVA'],
      trading_start: '09:00',
      trading_end: '17:00',
    })
  })

  test('shows limits already in force, and why new ones were refused', async () => {
    server.on(`GET ${LIMITS}`, {
      ...limits,
      permitted_instruments: ['SYN:GOLD'],
      trading_start: '08:00',
      trading_end: '16:00',
    })
    server.on(`PUT ${LIMITS}`, refuse(422, 'Set both a start and a different end time, or neither'))
    const { user } = await show(<Portfolio />)
    expect(await screen.findByLabelText('GOLD')).toBeChecked()
    expect(screen.getByLabelText('AUX200')).not.toBeChecked()
    expect(screen.getByLabelText('Trade from (Sydney)')).toHaveValue('08:00')
    await user.click(button('Save limits'))
    expect(await screen.findByText(/Set both a start/)).toBeVisible()
  })
})

describe('strategy lab', () => {
  const has = (run: Backtest, ...others: BacktestSummary[]) => {
    server.on('GET /backtests', [run, ...others])
    for (const r of [run, ...others]) server.on(`GET /backtests/${r.id}`, r)
  }
  const result = () => screen.findByRole('region', { name: 'Backtest result' })

  test('runs a strategy with its settings and opens the result', async () => {
    const queued: Backtest = {
      ...backtest,
      id: 'bt-2',
      status: 'queued',
      metrics: null,
      equity: null,
      trades: null,
      dataset: null,
    }
    server.on('POST /backtests', () => {
      has(queued, backtest)
      return queued
    })
    const { user } = await show(<Lab />)
    expect(await screen.findByText(/Choose a strategy and run it/)).toBeVisible()
    await screen.findByRole('option', { name: /GOLD/ })
    await user.clear(screen.getByLabelText('Fast average'))
    await user.type(screen.getByLabelText('Fast average'), '15')
    await user.click(screen.getByLabelText('Allow short'))
    await user.selectOptions(screen.getByLabelText('Market'), 'SYN:NOVA')
    expect(screen.getByLabelText('Size')).toHaveValue('100')
    await user.click(button('Run backtest'))
    expect(await result()).toHaveTextContent('Waiting for the worker')
    expect(server.sent('POST /backtests')).toEqual([
      {
        strategy_id: 'ma_cross',
        params: { fast: 15, stop_pct: 0, allow_short: true },
        instrument_id: 'SYN:NOVA',
        timeframe: '4h',
        start: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
        end: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
        size: '100',
        starting_cash: '100000',
        slippage_bps: '1',
        financing_rate_pct: '7',
      },
    ])
    // The worker finishes, and the page finds out by itself.
    has({ ...backtest, id: 'bt-2' })
    await waitFor(async () => expect(await result()).toHaveTextContent('Total return'), { timeout: 2500 })
  })

  test('another strategy brings its own settings, and a refusal is explained', async () => {
    server.on('POST /backtests', refuse(422, 'The end date is in the future'))
    const { user } = await show(<Lab />)
    await user.selectOptions(await screen.findByLabelText(/^Strategy/), 'channel_breakout')
    expect(screen.queryByLabelText('Fast average')).toBeNull()
    expect(screen.getByText('class ChannelBreakout: ...')).toBeInTheDocument()
    await user.click(button('Run backtest'))
    expect(await screen.findByText('The end date is in the future')).toBeVisible()
    expect(server.sent('POST /backtests')[0].params).toEqual({})
  })

  test('shows the figures, trades and where the data came from', async () => {
    has(backtest)
    await show(<Lab />)
    const region = await result()
    await waitFor(() => expect(region).toHaveTextContent('Moving average cross on AUX200, 4h bars'))
    expect(region).toHaveTextContent('Total return+10.0%Buy and hold −5.0%')
    expect(region).toHaveTextContent('Sharpe ratio1.23')
    expect(region).toHaveTextContent('Trades250% won')
    expect(region).toHaveTextContent('Total costsA$175spread 100, slippage 50, commission 0, financing 25')
    expect(region).toHaveTextContent('2,196 bars from 5 Jan 2026 to 6 Jan 2026, 0 missing')
    const [, won, lost] = within(screen.getByRole('table', { name: 'Backtest trades' })).getAllByRole('row')
    await waitFor(() =>
      expect(won).toHaveTextContent('Long5 Jan 20268000.06 Jan 20268100.0signal+A$200.00+A$190.00'),
    )
    expect(lost).toHaveTextContent(/^Short.*stop−A\$100\.00−A\$110\.00$/)
    expect(screen.getByRole('link', { name: /Download trades/ })).toHaveAttribute(
      'href',
      '/api/backtests/bt-1/trades.csv',
    )
  })

  test('says when a run was too short for some figures, or ran out of money', async () => {
    has({
      ...backtest,
      strategy_id: 'retired',
      config: { ...backtest.config, instrument_id: 'SYN:GONE' },
      metrics: {
        ...(backtest.metrics as NonNullable<Backtest['metrics']>),
        annualised_return: null,
        sharpe: null,
        win_rate: null,
        stopped_out: true,
      },
    })
    await show(<Lab />)
    const region = await result()
    expect(region).toHaveTextContent('retired on GONE')
    expect(region).toHaveTextContent('ran out of money')
    expect(region).toHaveTextContent('Annualised–Needs 90 days')
    expect(region).toHaveTextContent('Sharpe ratio–Needs 60 days')
  })

  test('compares runs, opens another one and cancels a running one', async () => {
    const running: Backtest = {
      ...backtest,
      id: 'bt-2',
      status: 'running',
      metrics: null,
      strategy_id: 'retired',
    }
    const old = {
      ...backtest,
      id: 'bt-3',
      metrics: { ...backtest.metrics, sharpe: null },
      config: { ...backtest.config, params: { allow_short: false } },
    } as Backtest
    has(backtest, running, old)
    server.on('POST /backtests/bt-2/cancel', () => has({ ...running, status: 'cancelled' }))
    const { user } = await show(<Lab />)
    const table = await screen.findByRole('region', { name: 'Compare runs' })
    const [, first, second, third] = within(table).getAllByRole('row')
    await waitFor(() =>
      expect(first).toHaveTextContent(
        'Moving average crossfast 20, allow short yes, stop pct 0AUX200 4h+10.0%−5.0%8.0%1.232',
      ),
    )
    expect(second).toHaveTextContent(/retired.*running/)
    expect(third).toHaveTextContent(/allow short no.*8\.0%–2/)
    await user.click(within(second as HTMLElement).getByRole('button', { name: 'Open' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel run' }))
    expect(await screen.findByText('This run was cancelled.')).toBeVisible()
  })

  test.each([
    ['failed', 'boom', 'This run failed. boom'],
    ['failed', null, 'This run failed.'],
    ['succeeded', null, 'Loading'],
  ] as const)('a %s run with error %s', async (state, error, text) => {
    has({ ...backtest, status: state, error, equity: null })
    await show(<Lab />)
    expect(await result()).toHaveTextContent(text)
  })

  test('has nothing to set up without strategies', async () => {
    server.on('GET /strategies', [])
    await show(<Lab />)
    expect(await screen.findByText(/Choose a strategy/)).toBeVisible()
    expect(screen.queryByRole('form', { name: 'New backtest' })).toBeNull()
  })

  test('works before the strategies have loaded', async () => {
    server.on('GET /strategies', pending)
    has(backtest)
    await show(<Lab />)
    expect(await result()).toHaveTextContent('ma_cross on AUX200')
    expect(await screen.findByRole('region', { name: 'Compare runs' })).toHaveTextContent('ma_cross')
    expect(strategies).toHaveLength(2)
  })
})
