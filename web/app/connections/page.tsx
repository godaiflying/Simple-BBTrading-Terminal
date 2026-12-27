'use client'

import { api, message } from '@/lib/api'
import { useConnections, useStatus, useWrite } from '@/lib/data'
import type { Connection } from '@/lib/types'

const STATE: Record<Connection['state'], string> = {
  ready: 'Ready',
  waiting: 'Settings found, not in use',
  not_configured: 'Not connected',
}

export default function Connections() {
  const { data = [] } = useConnections()
  const status = useStatus()
  const outage = useWrite(
    (active: boolean) => api('/simulated-outage', 'PUT', { active }),
    ['status', 'quotes'],
  )
  const active = status.data?.feed.ok === false
  return (
    <main className="page">
      <h1>Connections</h1>
      <div className="columns">
        <div className="stack">
          {['Market data', 'Broker', 'Models'].map((group) => (
            <section className="panel" key={group}>
              <h2 className="pad" style={{ paddingBottom: 4 }}>
                {group}
              </h2>
              <div className="scroll">
                <table aria-label={group}>
                  <tbody>
                    {data
                      .filter((c) => c.group === group)
                      .map((c) => (
                        <Row key={c.id} connection={c} />
                      ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
        <div className="stack">
          <section className="panel pad stack">
            <h2>Background worker</h2>
            <p>
              {status.data?.worker.ok
                ? 'Running. It fills working orders, checks stops and alerts, and runs backtests.'
                : 'Not running. Working orders, stops and alerts will not trigger.'}
            </p>
          </section>
          <section className="panel pad stack">
            <h2>Practise a price outage</h2>
            <p className="muted">
              Freezes the synthetic feed. After {status.data?.feed.max_age_s ?? 10} seconds its quotes count
              as stale, and orders, stops and alerts stop until prices return.
            </p>
            <button
              type="button"
              disabled={outage.isPending || !status.data}
              onClick={() => outage.mutate(!active)}
            >
              {active ? 'Restore prices' : 'Freeze prices'}
            </button>
            {outage.error && <p className="notice bad">{message(outage.error)}</p>}
          </section>
          <section className="panel pad stack">
            <h2>Adding keys</h2>
            <p className="muted">
              Keys go in the .env file next to compose.yaml, never in the browser. docs/api-setup.md lists
              where each one comes from. Restart the terminal after changing them.
            </p>
          </section>
        </div>
      </div>
    </main>
  )
}

function Row({ connection: c }: { connection: Connection }) {
  const test = useWrite(() => api<{ ok: boolean; message: string }>(`/connections/${c.id}/test`, 'POST'), [])
  return (
    <tr>
      <td className="wrap">
        <b>{c.name}</b>
        <div className="muted">{c.powers}</div>
      </td>
      <td className="wrap">
        <span className="health">
          <i className={c.state === 'ready' ? 'dot' : 'dot idle'} />
          {STATE[c.state]}
        </span>
        <div className="faint">{c.note}</div>
        {c.variables && <div className="faint">Settings: {c.variables}</div>}
      </td>
      <td className="num">
        {c.testable ? (
          <>
            <button
              type="button"
              className="small"
              disabled={test.isPending}
              onClick={() => test.mutate(undefined)}
            >
              Test
            </button>
            {test.data && <div className={test.data.ok ? 'up' : 'down'}>{test.data.message}</div>}
            {test.error && <div className="down">{message(test.error)}</div>}
          </>
        ) : null}
      </td>
    </tr>
  )
}
