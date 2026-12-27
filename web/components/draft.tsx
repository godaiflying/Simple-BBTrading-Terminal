'use client'

import { type FormEvent, useState } from 'react'
import { api, message } from '@/lib/api'
import { ACCOUNT, useDrafts, useInstrument, useWrite } from '@/lib/data'
import { price, shortId, viewOnly, when } from '@/lib/format'
import type { Draft } from '@/lib/types'
import { useWorkspace } from '@/lib/workspace'
import { ViewOnly } from './ticket'

export function DraftPanel({ onReview }: { onReview: () => void }) {
  const { layout, requestTicket } = useWorkspace()
  const [text, setText] = useState('')
  const drafts = useDrafts()
  const ask = useWrite(
    (request: string) =>
      api<Draft>('/drafts', 'POST', {
        account_id: ACCOUNT,
        instrument_id: layout.instrument_id,
        message: request,
      }),
    ['drafts'],
  )
  const mine = drafts.data?.filter((d) => d.instrument_id === layout.instrument_id) ?? []

  if (viewOnly(layout.instrument_id)) return <ViewOnly id={layout.instrument_id} />

  function send(event: FormEvent) {
    event.preventDefault()
    ask.mutate(text)
  }

  return (
    <div className="pad stack">
      <form className="stack" onSubmit={send}>
        <label className="field">
          <span>Model</span>
          <select defaultValue="fixture">
            <option value="fixture">Fixture model (fixed rules)</option>
            <option disabled>Claude, OpenAI, Gemini, Ollama: not connected</option>
          </select>
        </label>
        <label className="field">
          <span>What should it draft for {shortId(layout.instrument_id)}?</span>
          <textarea
            rows={2}
            value={text}
            maxLength={2000}
            placeholder="Buy 2, or leave empty to follow the trend"
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <button type="submit" className="primary" disabled={ask.isPending}>
          Draft an order
        </button>
        <p className="faint">
          It sees prices for this market only, not your account. A draft does nothing until you review and
          place it.
        </p>
      </form>
      {ask.error && <p className="notice bad">{message(ask.error)}</p>}
      {mine.slice(0, 3).map((d) => (
        <DraftCard
          key={d.id}
          draft={d}
          onReview={() => {
            requestTicket({ draft: d })
            onReview()
          }}
        />
      ))}
    </div>
  )
}

const LABEL: Record<Draft['status'], string> = {
  proposed: 'Ready to review',
  no_trade: 'No trade',
  blocked: 'Blocked',
  accepted: 'Used',
  dismissed: 'Dismissed',
  expired: 'Expired',
}

function DraftCard({ draft, onReview }: { draft: Draft; onReview: () => void }) {
  const decimals = useInstrument(draft.instrument_id)?.decimals ?? 2
  const dismiss = useWrite(() => api(`/drafts/${draft.id}/dismiss`, 'POST'), ['drafts'])
  const d = draft.decision
  const failed = draft.verdict.filter((v) => !v.ok)
  return (
    <article className="panel pad stack" style={{ gap: 7 }}>
      <div className="spread">
        <h3>
          {d?.action === 'propose'
            ? `${d.side === 'buy' ? 'Buy' : 'Sell'} ${d.size} ${d.order_type}`
            : d
              ? 'No trade'
              : 'Unusable answer'}
        </h3>
        <span className="tag">{LABEL[draft.status]}</span>
      </div>
      {d && <p>{d.rationale}</p>}
      {d?.action === 'propose' && (
        <p className="muted">
          Stop {price(d.attached_stop ?? null, decimals)}, target {price(d.attached_target ?? null, decimals)}
        </p>
      )}
      {failed.length > 0 && (
        <ul className="notice bad">
          {failed.map((v) => (
            <li key={v.code}>{v.message}</li>
          ))}
        </ul>
      )}
      <p className="faint">
        {draft.model_id}, using prices from {when(String(draft.data_refs.quote_as_of))}
      </p>
      {draft.status === 'proposed' && (
        <div className="row">
          <button type="button" className="primary" onClick={onReview}>
            Open in ticket
          </button>
          <button type="button" className="quiet" onClick={() => dismiss.mutate(undefined)}>
            Dismiss
          </button>
        </div>
      )}
    </article>
  )
}
