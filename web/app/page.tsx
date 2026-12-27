'use client'

import { useEffect, useState } from 'react'
import { ChartPanel } from '@/components/chart'
import { Fills, Positions, WorkingOrders } from '@/components/dealing'
import { DraftPanel } from '@/components/draft'
import { Ticket } from '@/components/ticket'
import { Watchlist } from '@/components/watchlist'
import { useAccount, useOrders } from '@/lib/data'
import { useWorkspace } from '@/lib/workspace'

export default function Trade() {
  const { ticket } = useWorkspace()
  const [side, setSide] = useState<'ticket' | 'draft'>('ticket')
  const [table, setTable] = useState<'positions' | 'orders' | 'fills'>('positions')
  const positions = useAccount().data?.positions.length ?? 0
  const working = useOrders().data?.filter((o) => o.status === 'working').length ?? 0

  // Any request for a ticket (chart button, shortcut, draft) brings the ticket forward.
  useEffect(() => setSide('ticket'), [ticket.key])

  return (
    <main className="trade">
      <Watchlist />
      <ChartPanel />
      <section className="panel ticket" aria-label="Order ticket">
        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={side === 'ticket'}
            onClick={() => setSide('ticket')}
          >
            Order ticket
          </button>
          <button type="button" role="tab" aria-selected={side === 'draft'} onClick={() => setSide('draft')}>
            Ask a model
          </button>
        </div>
        {side === 'ticket' ? <Ticket /> : <DraftPanel onReview={() => setSide('ticket')} />}
      </section>
      <section className="panel blotter" aria-label="Positions and orders">
        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={table === 'positions'}
            onClick={() => setTable('positions')}
          >
            Positions ({positions})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={table === 'orders'}
            onClick={() => setTable('orders')}
          >
            Working orders ({working})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={table === 'fills'}
            onClick={() => setTable('fills')}
          >
            Fills
          </button>
        </div>
        <div className="scroll">
          {table === 'positions' ? <Positions /> : table === 'orders' ? <WorkingOrders /> : <Fills />}
        </div>
      </section>
    </main>
  )
}
