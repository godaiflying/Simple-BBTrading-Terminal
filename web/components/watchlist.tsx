'use client'

import { useState } from 'react'
import { api, message } from '@/lib/api'
import {
  useAge,
  useInstruments,
  useQuotes,
  useReferenceMarkets,
  useReferenceQuotes,
  useWatchlists,
  useWrite,
} from '@/lib/data'
import { percent, price, shortId, tone, utcDay, viewOnly } from '@/lib/format'
import type { Watchlist as List, Quote, Received, ReferenceQuote } from '@/lib/types'
import { useWorkspace } from '@/lib/workspace'

interface Row {
  price: number | string | null
  change: number | null
  old: boolean
  note: string
}

type Age = ReturnType<typeof useAge>

const dealingRow = (quote: Received<Quote> | undefined, age: Age): Row => ({
  price: quote ? (Number(quote.bid) + Number(quote.ask)) / 2 : null,
  change: quote?.day_change_pct ?? null,
  old: !!quote && (quote.stale || age(quote).old),
  note: '',
})

/** A close is dated, so it is never mistaken for a price from now. The date is first: long names are cut off. */
const realRow = (quote: Received<ReferenceQuote> | undefined, failed: boolean, age: Age): Row => ({
  price: quote?.price ?? null,
  change: quote?.change_pct ?? null,
  old: failed || quote?.state === 'stale' || (quote?.state === 'live' && age(quote).old),
  note: quote?.change_since === 'previous close' && quote.as_of ? `${utcDay(quote.as_of)} close: ` : '',
})

export function Watchlist() {
  const { layout, update, open } = useWorkspace()
  const lists = useWatchlists()
  const instruments = useInstruments()
  const references = useReferenceMarkets()
  const [naming, setNaming] = useState(false)
  const list = lists.data?.find((l) => l.id === layout.watchlist_id) ?? lists.data?.[0]
  const quotes = useQuotes(list?.instruments ?? [])
  const real = useReferenceQuotes(list?.instruments ?? [])
  const age = useAge()
  const save = useWrite(
    (next: List) =>
      api<List>(`/watchlists/${next.id}`, 'PUT', { name: next.name, instruments: next.instruments }),
    ['watchlists'],
  )
  const create = useWrite(
    (name: string) => api<List>('/watchlists', 'POST', { name, instruments: [layout.instrument_id] }),
    ['watchlists'],
    (made) => {
      update({ watchlist_id: made.id })
      setNaming(false)
    },
  )
  const remove = useWrite((id: string) => api(`/watchlists/${id}`, 'DELETE'), ['watchlists'])

  const current = layout.instrument_id
  const listed = list?.instruments.includes(current)
  return (
    <section className="panel watch" aria-label="Watchlist">
      <div className="pad stack" style={{ gap: 6 }}>
        {naming ? (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              create.mutate(String(new FormData(e.currentTarget).get('name')))
            }}
          >
            <input
              name="name"
              aria-label="List name"
              placeholder="List name"
              required
              maxLength={40}
              // biome-ignore lint/a11y/noAutofocus: follows the New list button
              autoFocus
            />
            <button type="submit">Create</button>
          </form>
        ) : (
          <div className="row">
            <select
              aria-label="Watchlist"
              value={list?.id ?? ''}
              onChange={(e) => update({ watchlist_id: e.target.value })}
            >
              {lists.data?.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => setNaming(true)}>
              New
            </button>
          </div>
        )}
        {list && (
          <div className="row">
            <button
              type="button"
              className="small quiet"
              onClick={() =>
                save.mutate({
                  ...list,
                  instruments: listed
                    ? list.instruments.filter((i) => i !== current)
                    : [...list.instruments, current],
                })
              }
            >
              {listed ? `Remove ${shortId(current)}` : `Add ${shortId(current)}`}
            </button>
            {list.instruments.length === 0 && (lists.data?.length ?? 0) > 1 && (
              <button type="button" className="small quiet" onClick={() => remove.mutate(list.id)}>
                Delete list
              </button>
            )}
          </div>
        )}
        {(save.error ?? create.error) && <p className="notice bad">{message(save.error ?? create.error)}</p>}
      </div>
      {list?.instruments.map((id) => {
        const market = [...instruments, ...references].find((i) => i.id === id)
        if (!market) return null
        const row = viewOnly(id)
          ? realRow(real.data?.[id], real.isError, age)
          : dealingRow(quotes.data?.[id], age)
        return (
          <button
            type="button"
            key={id}
            className="watch-row"
            aria-current={id === current}
            onClick={() => open(id)}
          >
            <b>{shortId(id)}</b>
            <span className={row.old ? 'warn' : ''}>{price(row.price, market.decimals)}</span>
            <span className="name">
              {row.note}
              {market.name}
            </span>
            <span className={row.change === null ? '' : tone(row.change.toFixed(2))}>
              {row.change === null ? '' : percent(row.change / 100, 2, true)}
            </span>
          </button>
        )
      })}
      {list?.instruments.length === 0 && (
        <p className="empty">This list is empty. Open a market, then add it here.</p>
      )}
    </section>
  )
}
