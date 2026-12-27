import { act, screen, waitFor, within } from '@testing-library/react'
import { Fills, OrderHistory, Positions, WorkingOrders } from '@/components/dealing'
import { account, fill, order, position } from '../support/fixtures'
import { show, workspace } from '../support/render'
import { offline, pending, refuse, server } from '../support/server'

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const dialog = () => screen.getByRole('dialog')
const short = {
  ...position,
  id: 'pos-2',
  instrument_id: 'SYN:GOLD',
  side: 'sell' as const,
  stop: null,
  target: null,
  pnl: '-3',
}
const hold = (...positions: (typeof position)[]) =>
  server.on('GET /accounts/paper', { ...account, positions })
const CLOSE = 'POST /accounts/paper/positions/pos-1/close'

test.each([
  ['GET /accounts/paper', <Positions key="p" />, 'Loading positions'],
  ['GET /accounts/paper/orders', <WorkingOrders key="w" />, 'Loading orders'],
  [
    'GET /accounts/paper/orders',
    <OrderHistory key="o" selected={null} onSelect={() => {}} />,
    'Loading orders',
  ],
  ['GET /accounts/paper/fills', <Fills key="f" />, 'Loading fills'],
])('%s: says it is loading', async (route, ui, text) => {
  server.on(route, pending)
  await show(ui)
  expect(screen.getByText(text)).toBeVisible()
})

test.each([
  [<Positions key="p" />, /No open positions/],
  [<WorkingOrders key="w" />, /No working orders/],
  [<OrderHistory key="o" selected={null} onSelect={() => {}} />, /will be listed here/],
  [<Fills key="f" />, /No fills yet/],
])('an empty table says what goes there', async (ui, text) => {
  await show(ui)
  expect(await screen.findByText(text)).toBeVisible()
})

test('with no positions, B is only offered where it opens a ticket', async () => {
  await show(<Positions />)
  expect(await screen.findByText(/Press B to start a buy ticket/)).toBeVisible()
  act(() => workspace.open('REF:BTCUSD'))
  expect(screen.getByText(/No open positions/)).toHaveTextContent(
    'No open positions. To place a paper order, open one of the SYN markets.',
  )
})

describe('positions', () => {
  test('list each one, and its market opens the chart', async () => {
    hold(position, short)
    const { user } = await show(<Positions />)
    const row = await screen.findByRole('row', { name: /AUX200/ })
    await waitFor(() => expect(row).toHaveTextContent('Long27,990.08,000.0+A$20.007,900.08,200.0A$800.00'))
    expect(screen.getByRole('row', { name: /GOLD/ })).toHaveTextContent('Short')
    await user.click(button('GOLD'))
    expect(workspace.layout.instrument_id).toBe('SYN:GOLD')
  })

  test('close part of one', async () => {
    hold(position)
    server.on(CLOSE, { ...order, status: 'filled' })
    const { user } = await show(<Positions />)
    await user.click(await screen.findByRole('button', { name: 'Close' }))
    expect(dialog()).toHaveTextContent('You are long 2. This sells at the market price')
    const size = screen.getByLabelText('Size to close')
    await user.clear(size)
    await user.type(size, '0.5')
    await user.click(button('Close 0.5'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(server.sent(CLOSE)).toEqual([{ client_order_id: expect.any(String), size: '0.5' }])
  })

  test('a short is closed by buying, and can be kept', async () => {
    hold(short)
    const { user } = await show(<Positions />)
    await user.click(await screen.findByRole('button', { name: 'Close' }))
    expect(dialog()).toHaveTextContent('You are short 2. This buys')
    await user.click(button('Keep it open'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('a refused close says why and cannot be sent again', async () => {
    hold(position)
    server.on(CLOSE, { ...order, status: 'rejected', reason: 'The quote is stale' })
    const { user } = await show(<Positions />)
    await user.click(await screen.findByRole('button', { name: 'Close' }))
    await user.click(button('Close position'))
    expect(await screen.findByRole('alert')).toHaveTextContent('The quote is stale.')
    expect(button('Close position')).toBeDisabled()
    await user.click(button('Done'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('a close with no answer keeps its size and id, so trying again is safe', async () => {
    hold(position)
    server.on(CLOSE, offline)
    const { user } = await show(<Positions />)
    await user.click(await screen.findByRole('button', { name: 'Close' }))
    await user.click(button('Close position'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach')
    expect(screen.getByLabelText('Size to close')).toBeDisabled()
    await user.click(button('Close position'))
    await waitFor(() => expect(server.sent(CLOSE)).toHaveLength(2))
    const [first, second] = server.sent(CLOSE)
    expect(second).toEqual(first)
  })

  test('move the stop and remove the target', async () => {
    hold(position)
    const route = 'PUT /accounts/paper/positions/pos-1/exits'
    server.on(route, refuse(409, 'The stop must be below 8000'))
    const { user } = await show(<Positions />)
    await user.click(await screen.findByRole('button', { name: 'Stop and target' }))
    await user.clear(screen.getByLabelText('Take profit'))
    await user.click(button('Save'))
    expect(await screen.findByText('The stop must be below 8000')).toBeVisible()
    server.on(route, undefined)
    await user.click(button('Save'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(server.sent(route)[1]).toEqual({ stop: '7900', target: null })
  })

  test('changing exits can be abandoned', async () => {
    hold(short)
    const { user } = await show(<Positions />)
    await user.click(await screen.findByRole('button', { name: 'Stop and target' }))
    expect(screen.getByLabelText('Stop loss')).toHaveValue('')
    await user.click(button('Cancel'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('working orders', () => {
  const list = (...orders: (typeof order)[]) => server.on('GET /accounts/paper/orders', orders)
  const AMEND = 'PUT /accounts/paper/orders/ord-1'
  const CANCEL = 'POST /accounts/paper/orders/ord-1/cancel'

  test('show only open orders, and lock the ones still being confirmed', async () => {
    list(
      order,
      { ...order, id: 'ord-2', side: 'sell', status: 'submitted' },
      { ...order, id: 'ord-3', status: 'filled' },
    )
    await show(<WorkingOrders />)
    const rows = await screen.findAllByRole('row')
    expect(rows).toHaveLength(3)
    expect(rows[1]).toHaveTextContent('Buy limit')
    expect(rows[2]).toHaveTextContent('Sell limit')
    expect(rows[2]).toHaveTextContent('Awaiting confirmation')
    for (const b of within(rows[2] as HTMLElement).getAllByRole('button', { name: /Edit|Cancel/ }))
      expect(b).toBeDisabled()
  })

  test('edit one', async () => {
    list(order)
    server.on(AMEND, refuse(409, 'Over the limit'))
    const { user } = await show(<WorkingOrders />)
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    expect(dialog()).toHaveAccessibleName('Edit buy limit for AUX200')
    await user.clear(screen.getByLabelText('Price'))
    await user.type(screen.getByLabelText('Price'), '7960')
    await user.type(screen.getByLabelText('Stop loss'), '7800')
    await user.click(button('Save changes'))
    expect(await screen.findByText('Over the limit')).toBeVisible()
    server.on(AMEND, order)
    await user.click(button('Save changes'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(server.sent(AMEND)[1]).toEqual({
      size: '1',
      price: '7960',
      attached_stop: '7800',
      attached_target: '8100',
    })
  })

  test('leave one as it is', async () => {
    list(order)
    const { user } = await show(<WorkingOrders />)
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.click(button('Leave as it is'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('cancel one, and see it go once the server confirms', async () => {
    list(order)
    server.on(CANCEL, refuse(409, 'This one is filled'))
    const { user } = await show(<WorkingOrders />)
    await user.click(await screen.findByRole('button', { name: 'Cancel order' }))
    expect(await screen.findByText('This one is filled')).toBeVisible()
    server.on(CANCEL, () => {
      list()
      return order
    })
    await user.click(button('Cancel order'))
    expect(await screen.findByText(/No working orders/)).toBeVisible()
  })
})

test('fills show profit only for the part that closed something', async () => {
  server.on('GET /accounts/paper/fills', [
    fill,
    { ...fill, id: 'fill-2', side: 'sell', closed_size: '2', realised_pnl: '18', instrument_id: 'SYN:GONE' },
  ])
  await show(<Fills />)
  const [, opened, closed] = await screen.findAllByRole('row')
  expect(opened).toHaveTextContent(/Buy.*A\$1\.50–Simulated/)
  expect(closed).toHaveTextContent(/Sell.*7,990\.00.*\+A\$18\.00/)
})

test('order history names where an order came from and why it was rejected', async () => {
  server.on('GET /accounts/paper/orders', [
    { ...order, source: 'attached_stop', side: 'sell' },
    { ...order, id: 'ord-2', source: 'some_robot', status: 'rejected', reason: 'Over the limit' },
  ])
  const onSelect = jest.fn()
  const { user } = await show(<OrderHistory selected="ord-1" onSelect={onSelect} />)
  const [, first, second] = await screen.findAllByRole('row')
  expect(first).toHaveTextContent(/Sell limit.*Stop loss/)
  expect(first).toHaveAttribute('aria-selected', 'true')
  expect(second).toHaveTextContent(/some robot.*rejected: Over the limit/)
  await user.click(within(second as HTMLElement).getByRole('button', { name: 'Trace' }))
  expect(onSelect).toHaveBeenCalledWith('ord-2')
})
