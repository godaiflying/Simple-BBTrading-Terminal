'use client'

import { useState } from 'react'
import { api, message } from '@/lib/api'
import { useInstruments, useQuotes, useWatchlists, useWrite } from '@/lib/data'
import { percent, price, shortId, tone } from '@/lib/format'
import type { Watchlist as List } from '@/lib/types'
import { useWorkspace } from '@/lib/workspace'

export function Watchlist() {
  const { layout, update, open } = useWorkspace()
  const lists = useWatchlists()
  const instruments = useInstruments()
  const [naming, setNaming] = useState(false)
  const list = lists.data?.find((l) => l.id === layout.watchlist_id) ?? lists.data?.[0]
  const quotes = useQuotes(list?.instruments ?? [])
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
        const instrument = instruments.find((i) => i.id === id)
        const quote = quotes.data?.[id]
        if (!instrument) return null
        return (
          <button
            type="button"
            key={id}
            className="watch-row"
            aria-current={id === current}
            onClick={() => open(id)}
          >
            <b>{shortId(id)}</b>
            <span className={quote?.stale ? 'warn' : ''}>
              {quote ? price((Number(quote.bid) + Number(quote.ask)) / 2, instrument.decimals) : '–'}
            </span>
            <span className="name">{instrument.name}</span>
            <span className={quote ? tone(quote.day_change_pct.toFixed(2)) : ''}>
              {quote ? percent(quote.day_change_pct / 100, 2, true) : ''}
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
