'use client'

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useReducer } from 'react'
import { api } from './api'
import { viewOnly } from './format'
import type {
  Account,
  Alert,
  Backtest,
  BacktestSummary,
  Connection,
  Draft,
  Fill,
  Instrument,
  Order,
  OrderTerms,
  Preview,
  Quote,
  Received,
  ReferenceMarket,
  ReferenceQuote,
  Status,
  Strategy,
  Watchlist,
} from './types'

/** The one tradeable account in this version. */
export const ACCOUNT = 'paper'
const base = `/accounts/${ACCOUNT}`
const LIVE = 1000

const useInstrumentList = () =>
  useQuery({
    queryKey: ['instruments'],
    queryFn: () => api<Instrument[]>('/instruments'),
    staleTime: Number.POSITIVE_INFINITY,
  })
export const useInstruments = () => useInstrumentList().data ?? []

export function useInstrument(id: string) {
  return useInstruments().find((i) => i.id === id)
}

const useReferenceList = () =>
  useQuery({
    queryKey: ['reference-markets'],
    queryFn: () => api<ReferenceMarket[]>('/reference/markets'),
    staleTime: Number.POSITIVE_INFINITY,
  })
export const useReferenceMarkets = () => useReferenceList().data ?? []

/** True when a first answer has failed to come, including while it is being asked for again. */
export const neverCame = (query: { data: unknown; errorUpdateCount: number }) =>
  query.data === undefined && query.errorUpdateCount > 0

/** Whether the list that would describe this market could not be loaded. */
export function useListFailed(id: string) {
  const [paper, real] = [useInstrumentList(), useReferenceList()]
  return neverCame(viewOnly(id) ? real : paper)
}

const listed = (ids: string[], keep: (id: string) => boolean) =>
  [...new Set(ids.filter(keep))].sort().join(',')

/** Each price is marked with its own arrival. A query's `dataUpdatedAt` is 0 while it shows kept prices. */
function byMarket<T extends { instrument_id: string }>(quotes: T[]): Record<string, Received<T>> {
  const received_at = Date.now()
  return Object.fromEntries(quotes.map((q) => [q.instrument_id, { ...q, received_at }]))
}

/** Prices that can be dealt on. View-only markets are left out: they have none. */
export function useQuotes(ids: string[]) {
  const key = listed(ids, (id) => !viewOnly(id))
  return useQuery({
    queryKey: ['quotes', key],
    queryFn: async ({ signal }) =>
      byMarket(await api<Quote[]>(`/quotes?ids=${encodeURIComponent(key)}`, 'GET', undefined, signal)),
    enabled: key !== '',
    refetchInterval: LIVE,
    placeholderData: keepPreviousData,
  })
}

/** Prices of view-only markets. The other markets are left out. */
export function useReferenceQuotes(ids: string[]) {
  const key = listed(ids, viewOnly)
  return useQuery({
    queryKey: ['reference-quotes', key],
    queryFn: async ({ signal }) => {
      const path = `/reference/quotes?ids=${encodeURIComponent(key)}`
      return byMarket(await api<ReferenceQuote[]>(path, 'GET', undefined, signal))
    },
    enabled: key !== '',
    refetchInterval: LIVE,
    placeholderData: keepPreviousData,
  })
}

export const useStatus = () =>
  useQuery({ queryKey: ['status'], queryFn: () => api<Status>('/status'), refetchInterval: 2000 })

/**
 * Works out how old a price is now, and whether that is over the server's limit. The server's figure is
 * only true when it arrives, so this adds the time since and looks again every second, answers or not.
 */
export function useAge() {
  const limit = useStatus().data?.feed.max_age_s ?? 10
  const [, look] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const timer = setInterval(look, 1000)
    return () => clearInterval(timer)
  }, [])
  return (quote: Received<{ age_s: number | null }>) => {
    const seconds = (quote.age_s ?? 0) + Math.max(0, Date.now() - quote.received_at) / 1000
    return { seconds, old: seconds > limit }
  }
}

export const useAccount = () =>
  useQuery({ queryKey: ['account'], queryFn: () => api<Account>(base), refetchInterval: LIVE })
export const useOrders = () =>
  useQuery({ queryKey: ['orders'], queryFn: () => api<Order[]>(`${base}/orders`), refetchInterval: LIVE })
export const useFills = () =>
  useQuery({ queryKey: ['fills'], queryFn: () => api<Fill[]>(`${base}/fills`), refetchInterval: 2000 })
export const useWatchlists = () =>
  useQuery({ queryKey: ['watchlists'], queryFn: () => api<Watchlist[]>('/watchlists') })
export const useAlerts = () =>
  useQuery({ queryKey: ['alerts'], queryFn: () => api<Alert[]>('/alerts'), refetchInterval: 2000 })
export const useDrafts = () =>
  useQuery({ queryKey: ['drafts'], queryFn: () => api<Draft[]>('/drafts?limit=10'), refetchInterval: 5000 })
export const useConnections = () =>
  useQuery({ queryKey: ['connections'], queryFn: () => api<Connection[]>('/connections') })
export const useStrategies = () =>
  useQuery({ queryKey: ['strategies'], queryFn: () => api<Strategy[]>('/strategies') })

const isActive = (status?: string) => status === 'queued' || status === 'running'

export const useBacktests = () =>
  useQuery({
    queryKey: ['backtests'],
    queryFn: () => api<BacktestSummary[]>('/backtests'),
    refetchInterval: (query) => (query.state.data?.some((b) => isActive(b.status)) ? 700 : 10_000),
  })
export const useBacktest = (id: string | null) =>
  useQuery({
    queryKey: ['backtest', id],
    queryFn: () => api<Backtest>(`/backtests/${id}`),
    enabled: id !== null,
    refetchInterval: (query) => (isActive(query.state.data?.status) ? 500 : false),
  })

export function usePreview(terms: OrderTerms | null) {
  return useQuery({
    queryKey: ['preview', terms],
    queryFn: () => api<Preview>(`${base}/orders/preview`, 'POST', terms),
    enabled: terms !== null,
    refetchInterval: 2000,
    placeholderData: keepPreviousData,
    retry: false,
  })
}

/** A write followed by a refresh of everything it can affect. Writes are never retried automatically. */
export function useWrite<Input, Output = unknown>(
  run: (input: Input) => Promise<Output>,
  refresh: string[],
  onSuccess?: (output: Output) => void,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: run,
    retry: false,
    onSuccess,
    onSettled: () => {
      for (const key of refresh) client.invalidateQueries({ queryKey: [key] })
    },
  })
}

export const DEALING = ['account', 'orders', 'fills', 'drafts', 'activity']

export const submitOrder = (input: { clientOrderId: string; terms: OrderTerms; draftId: string | null }) =>
  api<Order>(`${base}/orders`, 'POST', {
    client_order_id: input.clientOrderId,
    terms: input.terms,
    draft_id: input.draftId,
  })
export const closePosition = (input: { id: string; clientOrderId: string; size: string }) =>
  api<Order>(`${base}/positions/${input.id}/close`, 'POST', {
    client_order_id: input.clientOrderId,
    size: input.size,
  })
export const setExits = (input: { id: string; stop: string | null; target: string | null }) =>
  api<void>(`${base}/positions/${input.id}/exits`, 'PUT', { stop: input.stop, target: input.target })
export const cancelOrder = (id: string) => api<Order>(`${base}/orders/${id}/cancel`, 'POST')
export const amendOrder = (
  input: { id: string } & Pick<OrderTerms, 'size' | 'price' | 'attached_stop' | 'attached_target'>,
) => {
  const { id, ...body } = input
  return api<Order>(`${base}/orders/${id}`, 'PUT', body)
}
