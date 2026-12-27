import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Ticket } from '@/components/ticket'
import type { Order, OrderTerms } from '@/lib/types'
import { draft, order, preview, refusedPreview } from '../support/fixtures'
import { show, workspace } from '../support/render'
import { offline, pending, refuse, server } from '../support/server'

const SUBMIT = 'POST /accounts/paper/orders'
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const field = (name: string) => screen.getByLabelText(name)
const answer = (change: Partial<Order>) => server.on(SUBMIT, { ...order, ...change })

async function open() {
  const view = await show(<Ticket />)
  await screen.findByRole('button', { name: /^Review/ })
  return view
}
async function review(user: Awaited<ReturnType<typeof open>>['user'], side = 'buy') {
  await user.click(button(`Review ${side} order`))
  await waitFor(() => expect(button(`Place paper ${side} order`)).toBeEnabled())
}

test('waits for prices', async () => {
  server.on('GET /quotes', pending)
  await show(<Ticket />)
  expect(screen.getByText('Loading prices')).toBeVisible()
})

test('market order: price it, review it, place it once, start another', async () => {
  answer({ status: 'filled', order_type: 'market', price: null, size: '0.2' })
  const { user } = await open()
  await user.click(button('Larger'))
  await waitFor(() => expect(screen.getByText('A$8,001.00')).toBeVisible())
  expect(screen.getByText('No stop set')).toBeVisible()
  await review(user)
  expect(screen.getByText('market, now 8,001.0')).toBeVisible()
  expect(screen.getByText('1 checks passed')).toBeVisible()
  await user.click(button('Place paper buy order'))
  expect(await screen.findByRole('status')).toHaveTextContent('Buy 0.2 AUX200: filled')
  expect(server.sent(SUBMIT)).toEqual([
    {
      client_order_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      draft_id: null,
      terms: {
        instrument_id: 'SYN:AUX200',
        side: 'buy',
        order_type: 'market',
        size: '0.2',
        price: null,
        attached_stop: null,
        attached_target: null,
      } satisfies OrderTerms,
    },
  ])
  await user.click(button('New order'))
  expect(field('Size (contracts)')).toHaveValue('0.1')
})

test('sell limit order with a stop and target', async () => {
  server.on('POST /accounts/paper/orders/preview', {
    ...preview,
    estimate: { ...preview.estimate, risk_at_stop: '42' },
  })
  answer({ side: 'sell', status: 'working', price: '8050' })
  const { user } = await open()
  await user.click(screen.getByRole('button', { name: /^Sell/ }))
  await user.click(button('Limit'))
  expect(button('Review sell order')).toBeDisabled()
  await user.type(field('Limit price'), '8050')
  await user.type(field('Stop loss'), '8100')
  await user.type(field('Take profit'), ' 7900 ')
  expect(await screen.findByText('A$42.00')).toBeVisible()
  await review(user, 'sell')
  expect(screen.getByText('limit at 8,050.0')).toBeVisible()
  await user.click(button('Place paper sell order'))
  expect(await screen.findByRole('status')).toHaveTextContent('It will fill if the price reaches 8,050.0.')
  expect(server.sent(SUBMIT)[0].terms).toMatchObject({
    side: 'sell',
    price: '8050',
    attached_stop: '8100',
    attached_target: '7900',
  })
})

test('text that is not a number cannot be sent', async () => {
  const { user } = await open()
  await user.click(button('Stop entry'))
  await user.type(field('Stop entry price'), '1e4')
  expect(button('Review buy order')).toBeDisabled()
  await user.clear(field('Stop entry price'))
  await user.type(field('Stop entry price'), '8100')
  expect(button('Review buy order')).toBeEnabled()
  await user.type(field('Stop loss'), 'low')
  expect(button('Review buy order')).toBeDisabled()
  await user.clear(field('Stop loss'))
  await user.clear(field('Size (contracts)'))
  expect(button('Review buy order')).toBeDisabled()
  await user.type(field('Size (contracts)'), '0')
  expect(button('Review buy order')).toBeDisabled()
  await user.click(button('Smaller'))
  expect(field('Size (contracts)')).toHaveValue('0.1')
})

test('an unfinished ticket shows no estimate and cannot be sent with Enter', async () => {
  const { user } = await open()
  await screen.findByText('A$8,001.00')
  await user.clear(field('Size (contracts)'))
  await waitFor(() => expect(screen.getByLabelText('Estimate')).toHaveTextContent('Value–Margin–'))
  fireEvent.submit(field('Size (contracts)').closest('form') as HTMLFormElement)
  expect(button('Review buy order')).toBeDisabled()
})

test('an order that would be refused says why and cannot be placed', async () => {
  server.on('POST /accounts/paper/orders/preview', refusedPreview)
  const { user } = await open()
  const why = await screen.findByLabelText('Why this order would be refused')
  expect(within(why).getByText(/over the A\$50,000 limit/)).toBeVisible()
  await user.click(button('Review buy order'))
  expect(button('Place paper buy order')).toBeDisabled()
  await user.click(button('Back to edit'))
  expect(button('Review buy order')).toBeVisible()
})

test('a failed estimate is shown', async () => {
  server.on('POST /accounts/paper/orders/preview', refuse(503, 'Feed is down'))
  await open()
  expect(await screen.findByText('Feed is down')).toBeVisible()
})

test('no answer: the only choice is to send the same order again', async () => {
  server.on(SUBMIT, offline)
  const { user } = await open()
  await review(user)
  await user.click(button('Place paper buy order'))
  expect(await screen.findByRole('alert')).toHaveTextContent('may or may not have been placed')
  expect(button('Back to edit')).toBeDisabled()
  answer({ status: 'filled' })
  await user.click(button('Check this order'))
  await screen.findByRole('status')
  const [first, second] = server.sent(SUBMIT)
  expect(second.client_order_id).toBe(first.client_order_id)
})

test('an order that takes too long may still exist, and keeps its id', async () => {
  jest.useFakeTimers({ advanceTimers: true })
  try {
    server.on(SUBMIT, pending)
    const { user } = await open()
    await review(user)
    await user.click(button('Place paper buy order'))
    await act(() => jest.advanceTimersByTimeAsync(30_000))
    expect(await screen.findByRole('alert')).toHaveTextContent('may or may not have been placed')
    expect(server.sent(SUBMIT)).toHaveLength(1)
    answer({ status: 'filled' })
    await user.click(button('Check this order'))
    expect(await screen.findByRole('status')).toHaveTextContent('Filled')
    const [first, second] = server.sent(SUBMIT)
    expect(second.client_order_id).toBe(first.client_order_id)
  } finally {
    jest.useRealTimers()
  }
})

test('a server fault counts as no answer; a clear refusal does not', async () => {
  server.on(SUBMIT, refuse(500, 'Broken'))
  const { user } = await open()
  await review(user)
  await user.click(button('Place paper buy order'))
  expect(await screen.findByRole('button', { name: 'Check this order' })).toBeEnabled()
  server.on(SUBMIT, refuse(409, 'That draft has expired'))
  await user.click(button('Check this order'))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('That draft has expired'))
  expect(button('Back to edit')).toBeEnabled()
})

test('the button locks while the order is on its way', async () => {
  server.on(SUBMIT, pending)
  const { user } = await open()
  await review(user)
  await user.click(button('Place paper buy order'))
  expect(await screen.findByRole('button', { name: 'Placing order' })).toBeDisabled()
})

test.each([
  ['rejected', { reason: 'Margin is not covered' }, 'Rejected. Margin is not covered.'],
  ['cancelled', {}, 'Cancelled.'],
  ['received', {}, 'Waiting for confirmation.'],
  ['submitted', {}, 'Waiting for confirmation.'],
] as const)('says what a %s order means', async (status, change, text) => {
  answer({ status, ...change })
  const { user } = await open()
  await review(user)
  await user.click(button('Place paper buy order'))
  expect(await screen.findByRole('status')).toHaveTextContent(text)
})

test('a draft fills the ticket, fixes the side and is named when placed', async () => {
  answer({ status: 'filled' })
  const { user } = await open()
  act(() => workspace.requestTicket({ draft }))
  expect(await screen.findByText(/Filled in from the model/)).toBeVisible()
  expect(screen.getByRole('button', { name: /^Buy/ })).toBeDisabled()
  expect(field('Limit price')).toHaveValue('8050')
  expect(field('Stop loss')).toHaveValue('8100')
  expect(field('Take profit')).toHaveValue('7900')
  await review(user, 'sell')
  await user.click(button('Place paper sell order'))
  await screen.findByRole('status')
  expect(server.sent(SUBMIT)[0].draft_id).toBe('dr-1')
})

test('a draft for another market is not used, and shares are counted in shares', async () => {
  await open()
  act(() => {
    workspace.open('SYN:NOVA')
    workspace.requestTicket({ draft, side: 'sell' })
  })
  expect(await screen.findByLabelText('Size (shares)')).toHaveValue('1')
  expect(screen.queryByText(/Filled in from the model/)).toBeNull()
  expect(button('Review sell order')).toBeVisible()
})
