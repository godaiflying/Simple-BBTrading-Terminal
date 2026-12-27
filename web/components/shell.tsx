'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { type ReactNode, useEffect, useLayoutEffect, useState } from 'react'
import { api } from '@/lib/api'
import { useAccount, useAlerts, useInstrument, useStatus, useWrite } from '@/lib/data'
import { clock, money, price, shortId, tone } from '@/lib/format'
import type { Alert, Environment } from '@/lib/types'
import { useWorkspace, WorkspaceProvider } from '@/lib/workspace'
import { Search } from './search'

export const PAGES = [
  { href: '/', name: 'Trade' },
  { href: '/portfolio', name: 'Portfolio' },
  { href: '/alerts', name: 'Alerts' },
  { href: '/lab', name: 'Strategy Lab' },
  { href: '/connections', name: 'Connections' },
]

const ENVIRONMENT: Record<Environment, string> = {
  paper: 'Paper: simulated money',
  ig_demo: 'IG demo',
  ig_live: 'IG LIVE: real money',
}

export function Shell({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } } }),
  )
  return (
    <QueryClientProvider client={client}>
      <WorkspaceProvider fallback={<Starting />}>
        <Frame>{children}</Frame>
      </WorkspaceProvider>
    </QueryClientProvider>
  )
}

function Starting() {
  const status = useStatus()
  return (
    <p className="empty">
      {status.isError ? 'The terminal’s server is not answering yet. Retrying.' : 'Opening your workspace'}
    </p>
  )
}

function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement && !!target.closest('input, select, textarea, dialog, [contenteditable]')
  )
}

function Frame({ children }: { children: ReactNode }) {
  const path = usePathname()
  const router = useRouter()
  const account = useAccount()
  const status = useStatus()
  const { requestTicket } = useWorkspace()
  const [searching, setSearching] = useState(false)

  // Layout effect: keys must work as soon as the screen shows. A plain effect attaches slightly later.
  useLayoutEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearching(true)
        return
      }
      if (typing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return
      const page = PAGES[Number(event.key) - 1]
      if (event.key === '/') {
        event.preventDefault()
        setSearching(true)
      } else if (page) router.push(page.href)
      else if (event.key === 'b' || event.key === 's') {
        // Opens a ticket to fill in. No key ever submits an order.
        requestTicket({ side: event.key === 'b' ? 'buy' : 'sell' })
        router.push('/')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [router, requestTicket])

  const environment = account.data?.environment ?? 'paper'
  return (
    <div className="shell" data-env={environment}>
      <div className="env-band" />
      <header className="topbar">
        <Link href="/" className="wordmark">
          Southerly
        </Link>
        <span className="env-badge">{ENVIRONMENT[environment]}</span>
        <nav className="nav" aria-label="Screens">
          {PAGES.map((p) => (
            <Link key={p.href} href={p.href} aria-current={path === p.href ? 'page' : undefined}>
              {p.name}
            </Link>
          ))}
        </nav>
        <button type="button" className="search-button push" onClick={() => setSearching(true)}>
          Find a market <kbd>/</kbd>
        </button>
        <Health failed={status.isError || account.isError} />
        <Clock />
      </header>
      <Figures />
      <TriggeredAlerts />
      {status.data && !status.data.feed.ok && (
        <div className="alert-bar bad" role="status">
          Prices stopped updating at {clock(new Date(status.data.feed.outage_since ?? 0))}. New orders are
          blocked until they resume.
          <Link href="/connections">Open Connections</Link>
        </div>
      )}
      {children}
      {searching && <Search onClose={() => setSearching(false)} />}
    </div>
  )
}

function Health({ failed }: { failed: boolean }) {
  const { data } = useStatus()
  const problem = failed
    ? 'Server not answering'
    : data && !data.feed.ok
      ? 'Prices are stale'
      : data && !data.worker.ok
        ? 'Order matching stopped'
        : null
  return (
    <Link href="/connections" className="health muted" style={{ textDecoration: 'none' }}>
      <i className={problem ? 'dot bad' : 'dot'} />
      {problem ?? 'All systems running'}
    </Link>
  )
}

function Clock() {
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => {
    setNow(new Date())
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <span className="muted">{now ? clock(now) : ''}</span>
}

function Figures() {
  const { data } = useAccount()
  if (!data) return <div className="figures muted">Loading account</div>
  return (
    <dl className="figures" aria-label="Account summary">
      <Figure name="Equity" value={money(data.equity)} />
      <Figure name="Available" value={money(data.available)} />
      <Figure name="Margin" value={money(data.margin_used)} />
      <Figure name="Open P&L" value={money(data.unrealised, { sign: true })} tone={tone(data.unrealised)} />
      <Figure name="Today" value={money(data.day_pnl, { sign: true })} tone={tone(data.day_pnl)} />
    </dl>
  )
}

function Figure({ name, value, tone: className }: { name: string; value: string; tone?: string }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd className={className}>{value}</dd>
    </div>
  )
}

function TriggeredAlerts() {
  const { data = [] } = useAlerts()
  return data
    .filter((a) => a.triggered_at && !a.acknowledged)
    .map((alert) => <Triggered key={alert.id} alert={alert} />)
}

function Triggered({ alert }: { alert: Alert }) {
  const instrument = useInstrument(alert.instrument_id)
  const { open } = useWorkspace()
  const router = useRouter()
  const dismiss = useWrite(() => api(`/alerts/${alert.id}/acknowledge`, 'POST'), ['alerts'])
  const decimals = instrument?.decimals ?? 2
  return (
    <div className="alert-bar" role="status">
      <span>
        <b>{shortId(alert.instrument_id)}</b> went {alert.condition} {price(alert.level, decimals)}. It was{' '}
        {price(alert.triggered_price, decimals)} at {clock(new Date(alert.triggered_at ?? 0))}.
      </span>
      <button
        type="button"
        className="small push"
        onClick={() => {
          open(alert.instrument_id)
          router.push('/')
        }}
      >
        Show chart
      </button>
      <button type="button" className="small" onClick={() => dismiss.mutate(undefined)}>
        Dismiss
      </button>
    </div>
  )
}
