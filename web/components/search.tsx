'use client'

import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { useReferenceMarkets } from '@/lib/data'
import type { Instrument } from '@/lib/types'
import { useWorkspace } from '@/lib/workspace'
import { PAGES } from './shell'

export function Search({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const router = useRouter()
  const { open } = useWorkspace()
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const results = useQuery({
    queryKey: ['search', text],
    queryFn: ({ signal }) =>
      api<Instrument[]>(`/instruments?q=${encodeURIComponent(text)}`, 'GET', undefined, signal),
    placeholderData: (previous) => previous,
  })

  useEffect(() => dialog.current?.showModal(), [])

  const query = text.trim().toLowerCase()
  const show = (id: string) => () => {
    open(id)
    router.push('/')
  }
  const real = useReferenceMarkets().filter((m) =>
    `${m.id} ${m.name} ${m.asset_class} ${m.keywords}`.toLowerCase().includes(query),
  )
  const options = [
    ...(results.data ?? []).map((i) => ({
      key: i.id,
      label: i.id,
      note: `${i.name}, ${i.product_type}, ${i.currency}`,
      go: show(i.id),
    })),
    ...real.map((m) => ({
      key: m.id,
      label: m.id,
      note: `${m.name}, real price, view only, ${m.currency}`,
      go: show(m.id),
    })),
    ...PAGES.filter((p) => query && p.name.toLowerCase().includes(query)).map((p) => ({
      key: p.href,
      label: p.name,
      note: 'Screen',
      go: () => router.push(p.href),
    })),
  ]
  const current = Math.min(active, options.length - 1)

  function choose(index: number) {
    options[index]?.go()
    dialog.current?.close()
  }

  return (
    <dialog ref={dialog} className="search" aria-label="Find a market" onClose={onClose}>
      <input
        // The dialog exists to be typed into, so it takes focus.
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls="search-options"
        aria-activedescendant={current >= 0 ? `option-${current}` : undefined}
        placeholder="Market, sector or screen"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setActive(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive(Math.min(current + 1, options.length - 1))
          else if (e.key === 'ArrowUp') setActive(Math.max(current - 1, 0))
          else if (e.key === 'Enter') choose(current)
          else return
          e.preventDefault()
        }}
      />
      <div className="options" id="search-options" role="listbox" aria-label="Results">
        {options.map((o, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the input handles the keyboard for the whole list
          // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the input, as the combobox pattern expects
          <div
            key={o.key}
            id={`option-${i}`}
            role="option"
            className="option"
            aria-selected={i === current}
            onClick={() => choose(i)}
          >
            <b>{o.label}</b>
            <span className="muted">{o.note}</span>
          </div>
        ))}
        {results.data && options.length === 0 && (
          <p className="empty">
            Nothing matches “{text}”. Try bitcoin, nasdaq, dow or one of the fictional SYN markets.
          </p>
        )}
      </div>
    </dialog>
  )
}
