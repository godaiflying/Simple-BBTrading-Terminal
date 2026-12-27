'use client'

import { useQuery } from '@tanstack/react-query'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { api } from './api'
import type { Draft, Layout, Side } from './types'

/** What the ticket should show next. `key` changes on every request so the same one can repeat. */
export interface TicketRequest {
  key: number
  side?: Side
  draft?: Draft
}

interface Workspace {
  layout: Layout
  update: (change: Partial<Layout>) => void
  open: (instrumentId: string) => void
  ticket: TicketRequest
  requestTicket: (request: Omit<TicketRequest, 'key'>) => void
}

const Context = createContext<Workspace | null>(null)

export function useWorkspace(): Workspace {
  const value = useContext(Context)
  if (!value) throw new Error('useWorkspace needs WorkspaceProvider')
  return value
}

/** Holds the saved layout. Changes apply at once and are written to the server shortly after. */
export function WorkspaceProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const saved = useQuery({
    queryKey: ['layout'],
    queryFn: () => api<Layout>('/layout'),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const [layout, setLayout] = useState<Layout | null>(null)
  const [ticket, setTicket] = useState<TicketRequest>({ key: 0 })
  const dirty = useRef(false)

  useEffect(() => {
    if (saved.data) setLayout((current) => current ?? saved.data)
  }, [saved.data])

  useEffect(() => {
    if (!layout || !dirty.current) return
    const timer = setTimeout(() => {
      dirty.current = false
      api('/layout', 'PUT', layout).catch(() => {
        dirty.current = true
      })
    }, 400)
    return () => clearTimeout(timer)
  }, [layout])

  const update = useCallback((change: Partial<Layout>) => {
    dirty.current = true
    setLayout((current) => current && { ...current, ...change })
  }, [])
  const open = useCallback((instrument_id: string) => update({ instrument_id }), [update])
  const requestTicket = useCallback(
    (request: Omit<TicketRequest, 'key'>) => setTicket((t) => ({ ...request, key: t.key + 1 })),
    [],
  )

  const value = useMemo(
    () => layout && { layout, update, open, ticket, requestTicket },
    [layout, update, open, ticket, requestTicket],
  )
  if (!value) return fallback
  return <Context value={value}>{children}</Context>
}
