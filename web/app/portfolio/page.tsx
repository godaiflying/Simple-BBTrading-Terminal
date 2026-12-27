'use client'

import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Fills, OrderHistory, Positions, WorkingOrders } from '@/components/dealing'
import { api, message } from '@/lib/api'
import { ACCOUNT, useAccount, useInstruments, useWrite } from '@/lib/data'
import { money, shortId, tone, when, words } from '@/lib/format'
import type { AuditEvent, RiskLimits } from '@/lib/types'

export default function Portfolio() {
  const { data } = useAccount()
  const [traced, setTraced] = useState<string | null>(null)
  return (
    <main className="page">
      <div className="spread">
        <h1>Portfolio and activity</h1>
        <a className="button" href={`/api/accounts/${ACCOUNT}/activity.csv`} download>
          Export activity (CSV)
        </a>
      </div>
      <div className="columns">
        <div className="stack">
          {data && (
            <dl className="panel tiles">
              <Tile name="Cash" value={money(data.cash)} note="Started with A$100,000" />
              <Tile
                name="Realised P&L"
                value={money(data.realised_total, { sign: true })}
                mark={data.realised_total}
              />
              <Tile name="Commission paid" value={money(Math.abs(Number(data.costs_total)))} />
              <Tile name="Gross exposure" value={money(data.gross_exposure)} />
            </dl>
          )}
          <Section title="Positions">
            <Positions />
          </Section>
          <Section title="Working orders">
            <WorkingOrders />
          </Section>
          <Section title="Order history">
            <OrderHistory selected={traced} onSelect={(id) => setTraced(id === traced ? null : id)} />
          </Section>
          <Section title="Fills">
            <Fills />
          </Section>
        </div>
        <div className="stack">
          {traced && <Trace orderId={traced} />}
          <Limits />
        </div>
      </div>
    </main>
  )
}

function Tile({ name, value, note, mark }: { name: string; value: string; note?: string; mark?: string }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd className={mark ? tone(mark) : ''}>
        {value}
        {note && <small>{note}</small>}
      </dd>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel">
      <h2 className="pad" style={{ paddingBottom: 4 }}>
        {title}
      </h2>
      <div className="scroll" style={{ maxHeight: 360 }}>
        {children}
      </div>
    </section>
  )
}

function Trace({ orderId }: { orderId: string }) {
  const { data = [] } = useQuery({
    queryKey: ['activity', orderId],
    queryFn: () => api<AuditEvent[]>(`/accounts/${ACCOUNT}/activity?order_id=${orderId}`),
  })
  return (
    <section className="panel pad stack" aria-label="Order trace">
      <h2>What happened to this order</h2>
      {[...data].reverse().map((e) => (
        <details key={e.id}>
          <summary>
            {words(e.kind.replace('order.', ''))} by {e.actor}, {when(e.at)}
          </summary>
          <pre>{JSON.stringify(e.detail, null, 1)}</pre>
        </details>
      ))}
      <p className="faint">Order {orderId}</p>
    </section>
  )
}

const AMOUNTS = [
  ['max_order_notional', 'Largest single order (A$)'],
  ['max_instrument_exposure', 'Largest exposure to one market (A$)'],
  ['max_gross_exposure', 'Largest total exposure (A$)'],
  ['max_daily_loss', 'Daily loss that blocks new risk (A$)'],
] as const

function Limits() {
  const limits = useQuery({
    queryKey: ['risk-limits'],
    queryFn: () => api<RiskLimits>(`/accounts/${ACCOUNT}/risk-limits`),
  })
  const instruments = useInstruments()
  const save = useWrite(
    (body: RiskLimits) => api<RiskLimits>(`/accounts/${ACCOUNT}/risk-limits`, 'PUT', body),
    ['risk-limits', 'preview'],
  )
  if (!limits.data) return null
  const current = limits.data

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (name: string) => String(form.get(name) ?? '').trim()
    const chosen = form.getAll('permitted').map(String)
    save.mutate({
      max_order_notional: value('max_order_notional'),
      max_instrument_exposure: value('max_instrument_exposure'),
      max_gross_exposure: value('max_gross_exposure'),
      max_daily_loss: value('max_daily_loss'),
      max_orders_per_minute: Number(value('max_orders_per_minute')),
      permitted_instruments: chosen.length === instruments.length ? [] : chosen,
      trading_start: value('trading_start') || null,
      trading_end: value('trading_end') || null,
    })
  }

  const all = current.permitted_instruments.length === 0
  return (
    <form className="panel pad stack" onSubmit={submit} aria-label="Order limits">
      <h2>Order limits</h2>
      <p className="faint">
        Checked on the server for every order, from tickets and drafts alike. They never block closing a
        position.
      </p>
      {AMOUNTS.map(([name, label]) => (
        <label className="field" key={name}>
          <span>{label}</span>
          <input name={name} inputMode="decimal" required defaultValue={current[name]} />
        </label>
      ))}
      <label className="field">
        <span>Orders per minute</span>
        <input
          name="max_orders_per_minute"
          type="number"
          min={1}
          max={600}
          required
          defaultValue={current.max_orders_per_minute}
        />
      </label>
      <div className="two">
        <label className="field">
          <span>Trade from (Sydney)</span>
          <input name="trading_start" type="time" defaultValue={current.trading_start ?? ''} />
        </label>
        <label className="field">
          <span>Trade until</span>
          <input name="trading_end" type="time" defaultValue={current.trading_end ?? ''} />
        </label>
      </div>
      <fieldset className="stack" style={{ gap: 4 }}>
        <legend>Markets allowed</legend>
        {instruments.map((i) => (
          <label className="check" key={i.id}>
            <input
              type="checkbox"
              name="permitted"
              value={i.id}
              defaultChecked={all || current.permitted_instruments.includes(i.id)}
            />
            {shortId(i.id)}
          </label>
        ))}
      </fieldset>
      {save.error && <p className="notice bad">{message(save.error)}</p>}
      {save.isSuccess && <p className="notice good">Limits saved. They apply from the next order.</p>}
      <button type="submit" className="primary" disabled={save.isPending}>
        Save limits
      </button>
    </form>
  )
}
