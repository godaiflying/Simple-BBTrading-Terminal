import { screen, waitFor, within } from '@testing-library/react'
import { DraftPanel } from '@/components/draft'
import { Watchlist } from '@/components/watchlist'
import { draft, layout, quote, watchlists } from '../support/fixtures'
import { show, workspace } from '../support/render'
import { pending, refuse, server } from '../support/server'

const button = (name: string | RegExp) => screen.getByRole('button', { name })

describe('watchlist', () => {
  const SAVE = 'PUT /watchlists/wl-1'

  test('shows each market with its price and opens it', async () => {
    const { user } = await show(<Watchlist />)
    const gold = await screen.findByRole('button', { name: /Synthetic Gold/ })
    await waitFor(() => expect(gold).toHaveTextContent('GOLD8,000.50Synthetic Gold+0.50%'))
    expect(screen.getByRole('button', { name: /Austral 200/ })).toHaveAttribute('aria-current', 'true')
    await user.click(gold)
    expect(workspace.layout.instrument_id).toBe('SYN:GOLD')
  })

  test('marks stale prices, waits for missing ones and skips unknown markets', async () => {
    server.on('GET /watchlists', [{ ...watchlists[0], instruments: ['SYN:AUX200', 'SYN:GOLD', 'SYN:GONE'] }])
    server.on('GET /quotes', [{ ...quote, stale: true }])
    await show(<Watchlist />)
    const row = await screen.findByRole('button', { name: /Austral 200/ })
    await waitFor(() => expect(within(row).getByText('8,000.5')).toHaveClass('warn'))
    expect(button(/Synthetic Gold/)).toHaveTextContent('–')
    expect(screen.queryByText('GONE')).toBeNull()
  })

  test('adds and removes the open market', async () => {
    server.on(SAVE, ({ body }: any) => {
      server.on('GET /watchlists', [{ id: 'wl-1', ...body }, watchlists[1]])
      return { id: 'wl-1', ...body }
    })
    const { user } = await show(<Watchlist />)
    await user.click(await screen.findByRole('button', { name: 'Remove AUX200' }))
    await user.click(await screen.findByRole('button', { name: 'Add AUX200' }))
    await screen.findByRole('button', { name: 'Remove AUX200' })
    expect(server.sent(SAVE).map((b) => b.instruments)).toEqual([['SYN:GOLD'], ['SYN:GOLD', 'SYN:AUX200']])
  })

  test('makes a list, chooses between lists and deletes an empty one', async () => {
    const made = { id: 'wl-3', name: 'Metals', instruments: ['SYN:AUX200'] }
    server.on('POST /watchlists', () => {
      server.on('GET /watchlists', [...watchlists, made])
      return made
    })
    server.on('DELETE /watchlists/wl-2', () => void server.on('GET /watchlists', [watchlists[0], made]))
    const { user } = await show(<Watchlist />)
    await user.click(await screen.findByRole('button', { name: 'New' }))
    await user.type(screen.getByLabelText('List name'), 'Metals{Enter}')
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Watchlist' })).toHaveValue('wl-3'))
    expect(server.sent('POST /watchlists')).toEqual([{ name: 'Metals', instruments: ['SYN:AUX200'] }])
    await user.selectOptions(screen.getByRole('combobox', { name: 'Watchlist' }), 'Empty')
    expect(await screen.findByText(/This list is empty/)).toBeVisible()
    await user.click(button('Delete list'))
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Empty' })).toBeNull())
  })

  test('says when a change could not be saved', async () => {
    server.on(SAVE, refuse(404, 'That watchlist no longer exists'))
    server.on('POST /watchlists', refuse(422, 'Too long'))
    const { user } = await show(<Watchlist />)
    await user.click(await screen.findByRole('button', { name: 'New' }))
    await user.type(screen.getByLabelText('List name'), 'x{Enter}')
    expect(await screen.findByText('Too long')).toBeVisible()
    await user.click(button('Remove AUX200'))
    expect(await screen.findByText('That watchlist no longer exists')).toBeVisible()
  })

  test('is usable while lists load and when there is only an empty one', async () => {
    server.on('GET /watchlists', pending)
    const first = await show(<Watchlist />)
    expect(screen.getByRole('combobox', { name: 'Watchlist' })).toBeEmptyDOMElement()
    first.unmount()
    server.on('GET /watchlists', [watchlists[1]])
    await show(<Watchlist />)
    expect(await screen.findByText(/This list is empty/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Delete list' })).toBeNull()
  })
})

describe('model drafts', () => {
  const list = (...drafts: (typeof draft)[]) => server.on('GET /drafts', drafts)

  test('asking sends the market and the message, never the account figures', async () => {
    server.on('POST /drafts', () => {
      list(draft)
      return draft
    })
    const { user } = await show(<DraftPanel onReview={() => {}} />)
    await user.type(screen.getByLabelText(/What should it draft for AUX200/), 'sell 2')
    await user.click(button('Draft an order'))
    expect(await screen.findByRole('article')).toHaveTextContent('Sell 2 limit')
    expect(server.sent('POST /drafts')).toEqual([
      { account_id: 'paper', instrument_id: 'SYN:AUX200', message: 'sell 2' },
    ])
  })

  test('a refused request is explained', async () => {
    server.on('POST /drafts', refuse(503, 'Feed is down'))
    const { user } = await show(<DraftPanel onReview={() => {}} />)
    await user.click(button('Draft an order'))
    expect(await screen.findByText('Feed is down')).toBeVisible()
  })

  test('a ready draft opens in the ticket or is dismissed, and is never placed from here', async () => {
    list(draft)
    server.on('POST /drafts/dr-1/dismiss', () => list({ ...draft, status: 'dismissed' }))
    const onReview = jest.fn()
    const { user } = await show(<DraftPanel onReview={onReview} />)
    const card = await screen.findByRole('article')
    await waitFor(() => expect(card).toHaveTextContent('Stop 8,100.0, target 7,900.0'))
    await user.click(button('Open in ticket'))
    expect(workspace.ticket.draft).toEqual(draft)
    expect(onReview).toHaveBeenCalled()
    await user.click(button('Dismiss'))
    expect(await screen.findByText('Dismissed')).toBeVisible()
    expect(server.calls.some((c) => c.path.includes('orders'))).toBe(false)
  })

  test('shows the last three for this market, with why a draft was blocked', async () => {
    const plain = {
      action: 'propose',
      side: 'buy',
      order_type: 'market',
      size: '1',
      rationale: 'Up.',
    } as const
    list(
      {
        ...draft,
        id: 'a',
        status: 'blocked',
        decision: plain,
        verdict: [
          { code: 'size', ok: true, message: 'Fine' },
          { code: 'max_order', ok: false, message: 'Too big' },
        ],
      },
      { ...draft, id: 'b', status: 'no_trade', decision: { action: 'no_trade', rationale: 'Quiet.' } },
      { ...draft, id: 'c', instrument_id: 'SYN:GOLD' },
      { ...draft, id: 'd', status: 'blocked', decision: null },
      { ...draft, id: 'e' },
    )
    await show(<DraftPanel onReview={() => {}} />)
    const cards = await screen.findAllByRole('article')
    expect(cards).toHaveLength(3)
    expect(cards[0]).toHaveTextContent(/Buy 1 market.*Blocked.*Stop –, target –.*Too big/)
    expect(cards[0]).not.toHaveTextContent('Fine')
    expect(cards[1]).toHaveTextContent(/No trade.*Quiet\./)
    expect(cards[2]).toHaveTextContent('Unusable answer')
  })

  test('a draft for a market no longer listed can still be read', async () => {
    server.on('GET /layout', { ...layout, instrument_id: 'SYN:GONE' })
    list({ ...draft, instrument_id: 'SYN:GONE' })
    await show(<DraftPanel onReview={() => {}} />)
    expect(await screen.findByText(/Stop 8,100\.00/)).toBeVisible()
  })
})
