'use client'

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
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
  Status,
  Strategy,
  Watchlist,
} from './types'

/** The one tradeable account in this version. */
export const ACCOUNT = 'paper'
const base = `/accounts/${ACCOUNT}`
const LIVE = 1000

export function useInstruments() {
  const query = useQuery({
    queryKey: ['instruments'],
    queryFn: () => api<Instrument[]>('/instruments'),
    staleTime: Number.POSITIVE_INFINITY,
  })
  return query.data ?? []
}

export function useInstrument(id: string) {
  return useInstruments().find((i) => i.id === id)
}

export function useQuotes(ids: string[]) {
  const key = [...new Set(ids)].sort().join(',')
  return useQuery({
    queryKey: ['quotes', key],
    queryFn: async () => {
      const quotes = await api<Quote[]>(`/quotes?ids=${encodeURIComponent(key)}`)
      return Object.fromEntries(quotes.map((q) => [q.instrument_id, q])) as Record<string, Quote>
    },
    enabled: key !== '',
    refetchInterval: LIVE,
    placeholderData: keepPreviousData,
  })
}

export const useStatus = () =>
  useQuery({ queryKey: ['status'], queryFn: () => api<Status>('/status'), refetchInterval: 2000 })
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
