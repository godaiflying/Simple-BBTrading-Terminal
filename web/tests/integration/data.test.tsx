import { act, renderHook, waitFor } from '@testing-library/react'
import {
  amendOrder,
  cancelOrder,
  closePosition,
  setExits,
  submitOrder,
  useQuotes,
  useWrite,
} from '@/lib/data'
import type { OrderTerms } from '@/lib/types'
import { Providers } from '../support/render'
import { refuse, server } from '../support/server'

const terms: OrderTerms = {
  instrument_id: 'SYN:AUX200',
  side: 'buy',
  order_type: 'market',
  size: '1',
  price: null,
  attached_stop: null,
  attached_target: null,
}

test('each order action calls its own endpoint with exactly the agreed fields', async () => {
  const base = '/accounts/paper'
  for (const route of [
    'POST /orders',
    'POST /orders/o1/cancel',
    'PUT /orders/o1',
    'POST /positions/p1/close',
  ])
    server.on(route.replace(' ', ` ${base}`), {})
  server.on(`PUT ${base}/positions/p1/exits`, undefined)

  await submitOrder({ clientOrderId: 'c1', terms, draftId: null })
  await closePosition({ id: 'p1', clientOrderId: 'c2', size: '1' })
  await setExits({ id: 'p1', stop: '1', target: null })
  await cancelOrder('o1')
  await amendOrder({ id: 'o1', size: '1', price: '2', attached_stop: null, attached_target: '3' })

  expect(server.calls.map((c) => [`${c.method} ${c.path.replace(base, '')}`, c.body])).toEqual([
    ['POST /orders', { client_order_id: 'c1', terms, draft_id: null }],
    ['POST /positions/p1/close', { client_order_id: 'c2', size: '1' }],
    ['PUT /positions/p1/exits', { stop: '1', target: null }],
    ['POST /orders/o1/cancel', undefined],
    ['PUT /orders/o1', { size: '1', price: '2', attached_stop: null, attached_target: '3' }],
  ])
})

test('quotes are asked for once per market and returned by market', async () => {
  const { result } = renderHook(() => useQuotes(['SYN:GOLD', 'SYN:AUX200', 'SYN:GOLD']), {
    wrapper: Providers,
  })
  await waitFor(() => expect(result.current.data).toBeDefined())
  expect(Object.keys(result.current.data ?? {})).toEqual(['SYN:AUX200', 'SYN:GOLD'])
  renderHook(() => useQuotes([]), { wrapper: Providers })
  expect(server.calls.filter((c) => c.path === '/quotes')).toHaveLength(1)
})

test('a failed write is not sent again', async () => {
  server.on('POST /accounts/paper/orders', refuse(500, 'Broken'))
  const { result } = renderHook(() => useWrite(submitOrder, ['orders']), { wrapper: Providers })
  act(() => result.current.mutate({ clientOrderId: 'c1', terms, draftId: null }))
  await waitFor(() => expect(result.current.isError).toBe(true))
  expect(server.sent('POST /accounts/paper/orders')).toHaveLength(1)
})
