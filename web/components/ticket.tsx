'use client'

import { type FormEvent, useEffect, useState } from 'react'
import { ApiError, message } from '@/lib/api'
import { DEALING, submitOrder, useInstrument, usePreview, useQuotes, useWrite } from '@/lib/data'
import { money, nudge, price, shortId, viewOnly, words } from '@/lib/format'
import type { Instrument, Order, OrderTerms, OrderType, Preview, Quote, Side } from '@/lib/types'
import { useWorkspace } from '@/lib/workspace'

interface Review {
  terms: OrderTerms
  draftId: string | null
  /** Made once per review, so however many times it is sent it is the same order. */
  clientOrderId: string
}

/** A decimal the server will accept, or null. Keeps the typed text; never rounds. */
const decimal = (text: string) => (/^\d+(\.\d+)?$/.test(text.trim()) && Number(text) > 0 ? text.trim() : null)

/** Shown where an order would start, on a market that has only outside prices. */
export function ViewOnly({ id }: { id: string }) {
  return (
    <p className="empty">
      {shortId(id)} is view only. Its real prices are for research and cannot be traded on. To place a paper
      order, open one of the SYN markets.
    </p>
  )
}

export function Ticket() {
  const { layout, ticket } = useWorkspace()
  const instrument = useInstrument(layout.instrument_id)
  const quote = useQuotes([layout.instrument_id]).data?.[layout.instrument_id]
  if (viewOnly(layout.instrument_id)) return <ViewOnly id={layout.instrument_id} />
  if (!instrument || !quote) return <p className="empty">Loading prices</p>
  // A new market or a new request starts a clean ticket. Nothing typed for one market can leak to another.
  return <Form key={`${instrument.id} ${ticket.key}`} instrument={instrument} quote={quote} />
}

function Form({ instrument, quote }: { instrument: Instrument; quote: Quote }) {
  const { ticket } = useWorkspace()
  const draft = ticket.draft?.instrument_id === instrument.id ? ticket.draft : undefined
  const from = draft?.decision
  const [side, setSide] = useState<Side>(from?.side ?? ticket.side ?? 'buy')
  const [type, setType] = useState<OrderType>(from?.order_type ?? 'market')
  const [size, setSize] = useState(from?.size ?? instrument.min_size)
  const [level, setLevel] = useState(from?.price ?? '')
  const [stop, setStop] = useState(from?.attached_stop ?? '')
  const [target, setTarget] = useState(from?.attached_target ?? '')
  const [review, setReview] = useState<Review | null>(null)

  const optional = (text: string) => (text.trim() === '' ? null : decimal(text))
  const complete =
    decimal(size) !== null &&
    (type === 'market' || decimal(level) !== null) &&
    [stop, target].every((t) => t.trim() === '' || decimal(t) !== null)
  const terms: OrderTerms | null = complete
    ? {
        instrument_id: instrument.id,
        side,
        order_type: type,
        size: size.trim(),
        price: type === 'market' ? null : decimal(level),
        attached_stop: optional(stop),
        attached_target: optional(target),
      }
    : null
  const settled = useSettled(terms)
  const preview = usePreview(settled)

  if (review)
    return <Confirm review={review} instrument={instrument} quote={quote} onBack={() => setReview(null)} />

  function startReview(event: FormEvent) {
    event.preventDefault()
    if (terms) setReview({ terms, draftId: draft?.id ?? null, clientOrderId: crypto.randomUUID() })
  }

  const step = (direction: 1 | -1) =>
    setSize(nudge(size, instrument.size_step, direction, instrument.min_size))
  return (
    <form className="pad stack" onSubmit={startReview}>
      {draft && <p className="notice">Filled in from the model’s draft. Change anything except the side.</p>}
      <fieldset className="sides" aria-label="Side">
        {(['sell', 'buy'] as const).map((s) => (
          <button
            type="button"
            key={s}
            data-side={s}
            aria-pressed={side === s}
            disabled={!!draft && side !== s}
            onClick={() => setSide(s)}
          >
            <span>{s === 'buy' ? 'Buy' : 'Sell'}</span>
            <strong>{price(s === 'buy' ? quote.ask : quote.bid, instrument.decimals)}</strong>
          </button>
        ))}
      </fieldset>
      <fieldset className="segmented" aria-label="Order type">
        {(['market', 'limit', 'stop'] as const).map((t) => (
          <button type="button" key={t} aria-pressed={type === t} onClick={() => setType(t)}>
            {t === 'market' ? 'Market' : t === 'limit' ? 'Limit' : 'Stop entry'}
          </button>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor="size">
          Size ({instrument.product_type === 'Share CFD' ? 'shares' : 'contracts'})
        </label>
        <div className="stepper">
          <button type="button" aria-label="Smaller" onClick={() => step(-1)}>
            −
          </button>
          <input id="size" inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} />
          <button type="button" aria-label="Larger" onClick={() => step(1)}>
            +
          </button>
        </div>
        <small>
          One is worth {instrument.currency} {Number(instrument.contract_size).toLocaleString('en-AU')} per
          1.0 move. Minimum {instrument.min_size}.
        </small>
      </div>
      {type !== 'market' && (
        <Level
          label={type === 'limit' ? 'Limit price' : 'Stop entry price'}
          value={level}
          onChange={setLevel}
          required
        />
      )}
      <div className="two">
        <Level label="Stop loss" value={stop} onChange={setStop} />
        <Level label="Take profit" value={target} onChange={setTarget} />
      </div>
      <Estimate preview={settled ? preview.data : undefined} />
      {preview.error && settled && <p className="notice bad">{message(preview.error)}</p>}
      <Problems preview={settled ? preview.data : undefined} />
      <button type="submit" className={side} disabled={!terms}>
        Review {side} order
      </button>
      <p className="faint">
        Orders last until you cancel them. Trailing and guaranteed stops are not available on the paper
        account.
      </p>
    </form>
  )
}

function Level(props: {
  label: string
  value: string
  onChange: (value: string) => void
  required?: boolean
}) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <input
        inputMode="decimal"
        placeholder={props.required ? '' : 'None'}
        required={props.required}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  )
}

/** Waits for typing to pause before asking the server to price the order. */
function useSettled(terms: OrderTerms | null): OrderTerms | null {
  const key = JSON.stringify(terms)
  const [settled, setSettled] = useState(key)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), 250)
    return () => clearTimeout(timer)
  }, [key])
  return JSON.parse(settled)
}

function Estimate({ preview }: { preview?: Preview }) {
  const e = preview?.estimate
  const rows: [string, string][] = [
    ['Value', e ? money(e.notional) : '–'],
    ['Margin', e ? money(e.margin) : '–'],
    ['Half-spread cost', e ? money(e.spread_cost) : '–'],
    ['Commission', e ? money(e.commission) : '–'],
    ['Loss at the stop', e?.risk_at_stop ? money(e.risk_at_stop) : 'No stop set'],
    ['Available after', e ? money(e.available_after) : '–'],
  ]
  return (
    <dl className="facts" aria-label="Estimate">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Problems({ preview }: { preview?: Preview }) {
  const failed = preview?.checks.filter((c) => !c.ok) ?? []
  if (failed.length === 0) return null
  return (
    <ul className="notice bad" aria-label="Why this order would be refused">
      {failed.map((c) => (
        <li key={c.code}>{c.message}</li>
      ))}
    </ul>
  )
}

function Confirm(props: { review: Review; instrument: Instrument; quote: Quote; onBack: () => void }) {
  const { review, instrument, quote, onBack } = props
  const { terms } = review
  const { requestTicket } = useWorkspace()
  const preview = usePreview(terms)
  const submit = useWrite(submitOrder, DEALING)
  const order = submit.data
  if (order) return <Outcome order={order} instrument={instrument} onDone={() => requestTicket({})} />

  // No answer is not a rejection: the order may exist. Only the same id may be sent again.
  const uncertain = submit.isError && !(submit.error instanceof ApiError && submit.error.status < 500)
  const live = price(terms.side === 'buy' ? quote.ask : quote.bid, instrument.decimals)
  const at = terms.price
    ? `${terms.order_type} at ${price(terms.price, instrument.decimals)}`
    : `market, now ${live}`
  return (
    <div className="pad stack">
      <h2>
        {terms.side === 'buy' ? 'Buy' : 'Sell'} {terms.size} {shortId(terms.instrument_id)}
      </h2>
      <dl className="facts">
        <div>
          <dt>Account</dt>
          <dd>Paper, simulated</dd>
        </div>
        <div>
          <dt>Order</dt>
          <dd>{at}</dd>
        </div>
        <div>
          <dt>Stop loss</dt>
          <dd>{price(terms.attached_stop, instrument.decimals)}</dd>
        </div>
        <div>
          <dt>Take profit</dt>
          <dd>{price(terms.attached_target, instrument.decimals)}</dd>
        </div>
      </dl>
      <Estimate preview={preview.data} />
      <Problems preview={preview.data} />
      {preview.data?.ok && (
        <details>
          <summary>{preview.data.checks.length} checks passed</summary>
          <ul className="checks faint">
            {preview.data.checks.map((c) => (
              <li key={c.code}>
                <span className="up">✓</span>
                {c.message}
              </li>
            ))}
          </ul>
        </details>
      )}
      {submit.isError && (
        <p className="notice bad" role="alert">
          {uncertain
            ? 'No answer came back, so this order may or may not have been placed. Checking again is safe: it cannot place a second one.'
            : message(submit.error)}
        </p>
      )}
      <button
        type="button"
        className={terms.side}
        disabled={submit.isPending || !preview.data?.ok}
        onClick={() => submit.mutate(review)}
      >
        {submit.isPending
          ? 'Placing order'
          : uncertain
            ? 'Check this order'
            : `Place paper ${terms.side} order`}
      </button>
      <button type="button" className="quiet" disabled={submit.isPending || uncertain} onClick={onBack}>
        Back to edit
      </button>
    </div>
  )
}

function Outcome({
  order,
  instrument,
  onDone,
}: {
  order: Order
  instrument: Instrument
  onDone: () => void
}) {
  const text = {
    filled: 'Filled. The position is in the table below the chart.',
    working: `Working. It will fill if the price reaches ${price(order.price, instrument.decimals)}.`,
    rejected: `Rejected. ${order.reason}.`,
    cancelled: 'Cancelled.',
    received: 'Sent. Waiting for confirmation.',
    submitted: 'Sent. Waiting for confirmation.',
  }[order.status]
  return (
    <div className="pad stack" role="status">
      <h2>
        {order.side === 'buy' ? 'Buy' : 'Sell'} {order.size} {shortId(order.instrument_id)}:{' '}
        {words(order.status)}
      </h2>
      <p className={`notice ${order.status === 'rejected' ? 'bad' : 'good'}`}>{text}</p>
      {/* biome-ignore lint/a11y/noAutofocus: returns the keyboard to the ticket after a submit */}
      <button type="button" className="primary" autoFocus onClick={onDone}>
        New order
      </button>
    </div>
  )
}
