'use client'

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { message } from '@/lib/api'
import {
  amendOrder,
  cancelOrder,
  closePosition,
  DEALING,
  setExits,
  useAccount,
  useFills,
  useInstruments,
  useOrders,
  useWrite,
} from '@/lib/data'
import { money, price, shortId, tone, viewOnly, when, words } from '@/lib/format'
import type { Order, Position } from '@/lib/types'
import { useWorkspace } from '@/lib/workspace'

function useDecimals() {
  const instruments = useInstruments()
  return (id: string) => instruments.find((i) => i.id === id)?.decimals ?? 2
}

export function Dialog({
  title,
  children,
  onClose,
}: {
  title: string
  children: ReactNode
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => ref.current?.showModal(), [])
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}>
      <div className="stack">
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  )
}

function Market({ id }: { id: string }) {
  const { open } = useWorkspace()
  return (
    <button
      type="button"
      className="quiet small"
      style={{ padding: 0, color: 'var(--ink)' }}
      onClick={() => open(id)}
    >
      <b>{shortId(id)}</b>
    </button>
  )
}

export function Positions() {
  const { layout } = useWorkspace()
  const { data } = useAccount()
  const decimals = useDecimals()
  const [closing, setClosing] = useState<Position | null>(null)
  const [editing, setEditing] = useState<Position | null>(null)
  if (!data) return <p className="empty">Loading positions</p>
  return (
    <>
      {data.positions.length === 0 ? (
        <p className="empty">
          No open positions.{' '}
          {viewOnly(layout.instrument_id)
            ? 'To place a paper order, open one of the SYN markets.'
            : 'Press B to start a buy ticket or S for a sell.'}
        </p>
      ) : (
        <table aria-label="Open positions">
          <thead>
            <tr>
              <th>Market</th>
              <th>Side</th>
              <th className="num">Size</th>
              <th className="num">Average</th>
              <th className="num">Now</th>
              <th className="num">Open P&L</th>
              <th className="num">Stop</th>
              <th className="num">Target</th>
              <th className="num">Margin</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.positions.map((p) => {
              const d = decimals(p.instrument_id)
              return (
                <tr key={p.id}>
                  <td>
                    <Market id={p.instrument_id} />
                  </td>
                  <td>{p.side === 'buy' ? 'Long' : 'Short'}</td>
                  <td className="num">{p.size}</td>
                  <td className="num">{price(p.average_price, d)}</td>
                  <td className="num">{price(p.mark, d)}</td>
                  <td className={`num ${tone(p.pnl)}`}>{money(p.pnl, { sign: true })}</td>
                  <td className="num">{price(p.stop, d)}</td>
                  <td className="num">{price(p.target, d)}</td>
                  <td className="num">{money(p.margin)}</td>
                  <td className="num">
                    <button type="button" className="small quiet" onClick={() => setEditing(p)}>
                      Stop and target
                    </button>
                    <button type="button" className="small" onClick={() => setClosing(p)}>
                      Close
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {closing && <CloseDialog position={closing} onClose={() => setClosing(null)} />}
      {editing && <ExitsDialog position={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function CloseDialog({ position, onClose }: { position: Position; onClose: () => void }) {
  const [clientOrderId] = useState(() => crypto.randomUUID())
  const [size, setSize] = useState(position.size)
  const close = useWrite(closePosition, DEALING, (order) => {
    if (order.status === 'filled') onClose()
  })
  const refused = close.data?.status === 'rejected' ? `${close.data.reason}.` : null
  const settled = close.isPending || close.isSuccess
  return (
    <Dialog title={`Close ${shortId(position.instrument_id)}`} onClose={onClose}>
      <p>
        You are {position.side === 'buy' ? 'long' : 'short'} {position.size}. This{' '}
        {position.side === 'buy' ? 'sells' : 'buys'} at the market price on the paper account.
      </p>
      <label className="field">
        <span>Size to close</span>
        {/* The id belongs to one set of terms, so the size locks once it has been sent. */}
        <input
          inputMode="decimal"
          value={size}
          disabled={settled || close.isError}
          onChange={(e) => setSize(e.target.value)}
        />
      </label>
      {(close.error || refused) && (
        <p className="notice bad" role="alert">
          {refused ?? message(close.error)}
        </p>
      )}
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={settled}
          onClick={() => close.mutate({ id: position.id, clientOrderId, size })}
        >
          {size === position.size ? 'Close position' : `Close ${size}`}
        </button>
        <button type="button" onClick={onClose}>
          {refused || close.isError ? 'Done' : 'Keep it open'}
        </button>
      </div>
    </Dialog>
  )
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim() || null

function ExitsDialog({ position, onClose }: { position: Position; onClose: () => void }) {
  const save = useWrite(setExits, DEALING, onClose)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    save.mutate({ id: position.id, stop: text(form, 'stop'), target: text(form, 'target') })
  }
  return (
    <Dialog title={`Stop and target for ${shortId(position.instrument_id)}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="two">
          <Input name="stop" label="Stop loss" value={position.stop} />
          <Input name="target" label="Take profit" value={position.target} />
        </div>
        <p className="faint">Leave a box empty to remove that exit.</p>
        {save.error && <p className="notice bad">{message(save.error)}</p>}
        <div className="row">
          <button type="submit" className="primary" disabled={save.isPending}>
            Save
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function Input({
  name,
  label,
  value,
  required,
}: {
  name: string
  label: string
  value: string | null
  required?: boolean
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        name={name}
        inputMode="decimal"
        defaultValue={value ?? ''}
        placeholder="None"
        required={required}
      />
    </label>
  )
}

export function WorkingOrders() {
  const { data } = useOrders()
  const decimals = useDecimals()
  const [editing, setEditing] = useState<Order | null>(null)
  const cancel = useWrite(cancelOrder, DEALING)
  const working = data?.filter((o) => ['working', 'submitted', 'received'].includes(o.status))
  if (!working) return <p className="empty">Loading orders</p>
  return (
    <>
      {cancel.error && <p className="notice bad">{message(cancel.error)}</p>}
      {working.length === 0 ? (
        <p className="empty">No working orders. Limit and stop entries wait here until they fill.</p>
      ) : (
        <table aria-label="Working orders">
          <thead>
            <tr>
              <th>Market</th>
              <th>Order</th>
              <th className="num">Size</th>
              <th className="num">Price</th>
              <th className="num">Stop</th>
              <th className="num">Target</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {working.map((o) => {
              const d = decimals(o.instrument_id)
              return (
                <tr key={o.id}>
                  <td>
                    <Market id={o.instrument_id} />
                  </td>
                  <td>
                    {o.side === 'buy' ? 'Buy' : 'Sell'} {o.order_type}
                  </td>
                  <td className="num">{o.size}</td>
                  <td className="num">{price(o.price, d)}</td>
                  <td className="num">{price(o.attached_stop, d)}</td>
                  <td className="num">{price(o.attached_target, d)}</td>
                  <td>{o.status === 'working' ? 'Working' : 'Awaiting confirmation'}</td>
                  <td className="num">
                    <button
                      type="button"
                      className="small quiet"
                      disabled={o.status !== 'working'}
                      onClick={() => setEditing(o)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="small"
                      disabled={o.status !== 'working' || cancel.isPending}
                      onClick={() => cancel.mutate(o.id)}
                    >
                      Cancel order
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {editing && <AmendDialog order={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function AmendDialog({ order, onClose }: { order: Order; onClose: () => void }) {
  const save = useWrite(amendOrder, DEALING, onClose)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    save.mutate({
      id: order.id,
      size: String(form.get('size')).trim(),
      price: text(form, 'price'),
      attached_stop: text(form, 'stop'),
      attached_target: text(form, 'target'),
    })
  }
  return (
    <Dialog
      title={`Edit ${order.side} ${order.order_type} for ${shortId(order.instrument_id)}`}
      onClose={onClose}
    >
      <form className="stack" onSubmit={submit}>
        <div className="two">
          <Input name="size" label="Size" value={order.size} required />
          <Input name="price" label="Price" value={order.price} required />
          <Input name="stop" label="Stop loss" value={order.attached_stop} />
          <Input name="target" label="Take profit" value={order.attached_target} />
        </div>
        {save.error && <p className="notice bad">{message(save.error)}</p>}
        <div className="row">
          <button type="submit" className="primary" disabled={save.isPending}>
            Save changes
          </button>
          <button type="button" onClick={onClose}>
            Leave as it is
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export function Fills() {
  const { data } = useFills()
  const decimals = useDecimals()
  if (!data) return <p className="empty">Loading fills</p>
  if (data.length === 0) return <p className="empty">No fills yet.</p>
  return (
    <table aria-label="Fills">
      <thead>
        <tr>
          <th>Time (Sydney)</th>
          <th>Market</th>
          <th>Side</th>
          <th className="num">Size</th>
          <th className="num">Price</th>
          <th className="num">Commission</th>
          <th className="num">Realised P&L</th>
          <th>Source</th>
        </tr>
      </thead>
      <tbody>
        {data.map((f) => (
          <tr key={f.id}>
            <td>{when(f.at)}</td>
            <td>
              <Market id={f.instrument_id} />
            </td>
            <td>{f.side === 'buy' ? 'Buy' : 'Sell'}</td>
            <td className="num">{f.size}</td>
            <td className="num">{price(f.price, decimals(f.instrument_id))}</td>
            <td className="num">{money(f.commission)}</td>
            <td className={`num ${tone(f.realised_pnl)}`}>
              {f.closed_size === '0' ? '–' : money(f.realised_pnl, { sign: true })}
            </td>
            <td>
              <span className="tag">Simulated</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const SOURCE: Record<string, string> = {
  manual: 'Ticket',
  close: 'Close button',
  ai_draft: 'Model draft',
  attached_stop: 'Stop loss',
  attached_target: 'Take profit',
}

export function OrderHistory({
  onSelect,
  selected,
}: {
  onSelect: (id: string) => void
  selected: string | null
}) {
  const { data } = useOrders()
  const decimals = useDecimals()
  if (!data) return <p className="empty">Loading orders</p>
  if (data.length === 0)
    return <p className="empty">Orders you place will be listed here, including rejected ones.</p>
  return (
    <table aria-label="Order history">
      <thead>
        <tr>
          <th>Time (Sydney)</th>
          <th>Market</th>
          <th>Order</th>
          <th className="num">Size</th>
          <th className="num">Price</th>
          <th>From</th>
          <th>Status</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {data.map((o) => (
          <tr key={o.id} aria-selected={o.id === selected}>
            <td>{when(o.created_at)}</td>
            <td>{shortId(o.instrument_id)}</td>
            <td>
              {o.side === 'buy' ? 'Buy' : 'Sell'} {o.order_type}
            </td>
            <td className="num">{o.size}</td>
            <td className="num">{price(o.price, decimals(o.instrument_id))}</td>
            <td>{SOURCE[o.source] ?? words(o.source)}</td>
            <td className={o.reason ? 'wrap' : ''}>
              {words(o.status)}
              {o.reason && <span className="faint">: {o.reason}</span>}
            </td>
            <td className="num">
              <button type="button" className="small quiet" onClick={() => onSelect(o.id)}>
                Trace
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
