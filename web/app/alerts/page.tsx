'use client'

import { type FormEvent, useState } from 'react'
import { api, message } from '@/lib/api'
import { useAlerts, useInstruments, useQuotes, useWrite } from '@/lib/data'
import { price, shortId, viewOnly, when } from '@/lib/format'
import type { Alert } from '@/lib/types'
import { useWorkspace } from '@/lib/workspace'

export default function Alerts() {
  const { layout } = useWorkspace()
  const instruments = useInstruments()
  const alerts = useAlerts()
  const [chosen, setMarket] = useState(viewOnly(layout.instrument_id) ? null : layout.instrument_id)
  // Alerts watch the markets that can be dealt on, so a view-only chart starts on the first of those.
  const market = chosen ?? instruments[0]?.id ?? ''
  const instrument = instruments.find((i) => i.id === market)
  const quote = useQuotes(market ? [market] : []).data?.[market]
  const create = useWrite(
    (body: Pick<Alert, 'instrument_id' | 'condition' | 'level'>) => api<Alert>('/alerts', 'POST', body),
    ['alerts'],
  )
  const remove = useWrite((id: string) => api(`/alerts/${id}`, 'DELETE'), ['alerts'])
  const decimals = (id: string) => instruments.find((i) => i.id === id)?.decimals ?? 2

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    create.mutate({
      instrument_id: market,
      condition: form.get('condition') as Alert['condition'],
      level: String(form.get('level')).trim(),
    })
  }

  return (
    <main className="page">
      <h1>Price alerts</h1>
      <div className="columns">
        <section className="panel scroll">
          {alerts.data?.length ? (
            <table aria-label="Price alerts">
              <thead>
                <tr>
                  <th>Market</th>
                  <th>When the mid price is</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {alerts.data.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <b>{shortId(a.instrument_id)}</b>
                    </td>
                    <td>
                      {a.condition} {price(a.level, decimals(a.instrument_id))}
                    </td>
                    <td>
                      {a.triggered_at
                        ? `Triggered ${when(a.triggered_at)} at ${price(a.triggered_price, decimals(a.instrument_id))}`
                        : 'Watching'}
                    </td>
                    <td className="num">
                      <button type="button" className="small" onClick={() => remove.mutate(a.id)}>
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="empty">
              No alerts yet. Each one fires once and shows a bar at the top of every screen.
            </p>
          )}
        </section>
        <div className="stack">
          <form className="panel pad stack" onSubmit={submit} aria-label="New alert">
            <h2>New alert</h2>
            <label className="field">
              <span>Market</span>
              <select value={market} onChange={(e) => setMarket(e.target.value)}>
                {instruments.map((i) => (
                  <option key={i.id} value={i.id}>
                    {shortId(i.id)}: {i.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="two">
              <label className="field">
                <span>Mid price goes</span>
                <select name="condition">
                  <option value="above">above</option>
                  <option value="below">below</option>
                </select>
              </label>
              <label className="field">
                <span>Level</span>
                <input name="level" inputMode="decimal" required />
              </label>
            </div>
            {quote && instrument && (
              <p className="faint">
                Now {price(quote.bid, instrument.decimals)} bid, {price(quote.ask, instrument.decimals)} ask
              </p>
            )}
            {create.error && <p className="notice bad">{message(create.error)}</p>}
            <button type="submit" className="primary" disabled={create.isPending}>
              Create alert
            </button>
          </form>
          <section className="panel pad stack">
            <h2>News, filings and calendar</h2>
            <p className="muted">
              Not connected yet. They arrive with the research screens in Phase 4, and event alerts come with
              them.
            </p>
          </section>
        </div>
      </div>
    </main>
  )
}
