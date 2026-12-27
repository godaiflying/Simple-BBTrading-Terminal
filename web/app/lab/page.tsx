'use client'

import { type FormEvent, useState } from 'react'
import { EquityChart } from '@/components/equity'
import { api, message } from '@/lib/api'
import { useBacktest, useBacktests, useInstrument, useInstruments, useStrategies, useWrite } from '@/lib/data'
import { money, percent, shortId, tone, utcDate, when, words } from '@/lib/format'
import type { Backtest, BacktestConfig, BacktestSummary, Strategy } from '@/lib/types'

export default function Lab() {
  const strategies = useStrategies()
  const runs = useBacktests()
  const [chosen, setChosen] = useState<string | null>(null)
  const selected = chosen ?? runs.data?.[0]?.id ?? null
  const detail = useBacktest(selected)
  return (
    <main className="page">
      <h1>Strategy Lab</h1>
      <div className="lab">
        {strategies.data && <Setup strategies={strategies.data} onQueued={setChosen} />}
        <div className="stack">
          {detail.data ? (
            <Results
              run={detail.data}
              strategy={strategies.data?.find((s) => s.id === detail.data.strategy_id)}
            />
          ) : (
            <p className="panel empty">Choose a strategy and run it. The result opens here.</p>
          )}
          {runs.data && runs.data.length > 0 && (
            <Runs
              runs={runs.data}
              strategies={strategies.data ?? []}
              selected={selected}
              onSelect={setChosen}
            />
          )}
        </div>
      </div>
    </main>
  )
}

const isoDay = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)

function Setup({ strategies, onQueued }: { strategies: Strategy[]; onQueued: (id: string) => void }) {
  const instruments = useInstruments()
  const [strategyId, setStrategyId] = useState(strategies[0]?.id ?? '')
  const [market, setMarket] = useState('SYN:AUX200')
  const strategy = strategies.find((s) => s.id === strategyId)
  const instrument = instruments.find((i) => i.id === market)
  const run = useWrite(
    (config: BacktestConfig) => api<BacktestSummary>('/backtests', 'POST', config),
    ['backtests'],
    (made) => onQueued(made.id),
  )
  if (!strategy) return null

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (name: string) => String(form.get(name) ?? '').trim()
    const params = Object.fromEntries(
      (strategy?.params ?? []).map((p) => [
        p.name,
        p.kind === 'bool' ? form.has(`param.${p.name}`) : Number(value(`param.${p.name}`)),
      ]),
    )
    run.mutate({
      strategy_id: strategyId,
      params,
      instrument_id: market,
      timeframe: value('timeframe'),
      start: value('start'),
      end: value('end'),
      size: value('size'),
      starting_cash: value('starting_cash'),
      slippage_bps: value('slippage_bps'),
      financing_rate_pct: value('financing_rate_pct'),
    })
  }

  return (
    <form className="panel pad stack" onSubmit={submit} aria-label="New backtest">
      <label className="field">
        <span>Strategy</span>
        <select value={strategyId} onChange={(e) => setStrategyId(e.target.value)}>
          {strategies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <small>{strategy.summary}</small>
      </label>
      <div className="stack" key={strategy.id}>
        {strategy.params.map((p) =>
          p.kind === 'bool' ? (
            <label className="check" key={p.name}>
              <input type="checkbox" name={`param.${p.name}`} defaultChecked={Boolean(p.default)} />
              {p.label}
            </label>
          ) : (
            <label className="field" key={p.name}>
              <span>{p.label}</span>
              <input
                name={`param.${p.name}`}
                type="number"
                required
                step={p.kind === 'int' ? 1 : 'any'}
                min={p.minimum ?? undefined}
                max={p.maximum ?? undefined}
                defaultValue={Number(p.default)}
              />
              {p.help && <small>{p.help}</small>}
            </label>
          ),
        )}
      </div>
      <label className="field">
        <span>Market</span>
        <select value={market} onChange={(e) => setMarket(e.target.value)}>
          {instruments.map((i) => (
            <option key={i.id} value={i.id}>
              {shortId(i.id)}: {i.name}
            </option>
          ))}
        </select>
      </label>
      <div className="two">
        <label className="field">
          <span>Bars</span>
          <select name="timeframe" defaultValue="4h">
            <option>1h</option>
            <option>4h</option>
            <option>1D</option>
          </select>
        </label>
        <label className="field">
          <span>Size</span>
          <input
            name="size"
            inputMode="decimal"
            required
            key={market}
            defaultValue={instrument?.asset_class === 'Shares' ? '100' : '2'}
          />
        </label>
        <label className="field">
          <span>From</span>
          <input name="start" type="date" required defaultValue={isoDay(730)} />
        </label>
        <label className="field">
          <span>To</span>
          <input name="end" type="date" required defaultValue={isoDay(1)} />
        </label>
      </div>
      <details>
        <summary>Costs and starting cash</summary>
        <div className="stack" style={{ paddingTop: 8 }}>
          <label className="field">
            <span>Starting cash (A$)</span>
            <input name="starting_cash" inputMode="decimal" required defaultValue="100000" />
          </label>
          <label className="field">
            <span>Slippage per fill (basis points)</span>
            <input name="slippage_bps" inputMode="decimal" required defaultValue="1" />
          </label>
          <label className="field">
            <span>Overnight financing (% a year)</span>
            <input name="financing_rate_pct" inputMode="decimal" required defaultValue="7" />
          </label>
          <p className="faint">Spread and commission come from the market’s own terms.</p>
        </div>
      </details>
      {run.error && <p className="notice bad">{message(run.error)}</p>}
      <button type="submit" className="primary" disabled={run.isPending}>
        Run backtest
      </button>
      <details>
        <summary>Strategy code (read-only)</summary>
        <pre style={{ maxHeight: 320 }}>{strategy.source}</pre>
        <p className="faint">
          Writing and importing your own code arrives in Phase 3, in an isolated worker.
        </p>
      </details>
    </form>
  )
}

function Results({ run, strategy }: { run: Backtest; strategy?: Strategy }) {
  const decimals = useInstrument(run.config.instrument_id)?.decimals ?? 2
  const cancel = useWrite(() => api(`/backtests/${run.id}/cancel`, 'POST'), ['backtests', 'backtest'])
  const title = `${strategy?.name ?? run.strategy_id} on ${shortId(run.config.instrument_id)}, ${run.config.timeframe} bars`
  const m = run.metrics
  if (run.status !== 'succeeded' || !m || !run.equity || !run.trades || !run.dataset) {
    const text = {
      queued: 'Waiting for the worker',
      running: 'Running',
      failed: `This run failed. ${run.error ?? ''}`,
      cancelled: 'This run was cancelled.',
      succeeded: 'Loading',
    }[run.status]
    return (
      <section className="panel pad stack" aria-label="Backtest result">
        <h2>{title}</h2>
        <p role="status">{text}</p>
        {(run.status === 'queued' || run.status === 'running') && (
          <div>
            <button type="button" onClick={() => cancel.mutate(undefined)}>
              Cancel run
            </button>
          </div>
        )}
      </section>
    )
  }
  const costs = Object.entries(m.costs)
  return (
    <section className="panel" aria-label="Backtest result">
      <div className="pad spread">
        <h2>{title}</h2>
        <span className="tag">Backtest on synthetic prices</span>
      </div>
      {m.stopped_out && <p className="notice bad">The account ran out of money, so the run stopped early.</p>}
      <dl className="tiles">
        <Tile
          name="Total return"
          value={percent(m.total_return, 1, true)}
          mark={m.total_return}
          note={`Buy and hold ${percent(m.benchmark_return, 1, true)}`}
        />
        <Tile
          name="Annualised"
          value={percent(m.annualised_return, 1, true)}
          note={m.annualised_return === null ? 'Needs 90 days' : undefined}
        />
        <Tile
          name="Worst drawdown"
          value={percent(m.max_drawdown)}
          note={`Buy and hold ${percent(m.benchmark_max_drawdown)}`}
        />
        <Tile
          name="Sharpe ratio"
          value={m.sharpe === null ? '–' : m.sharpe.toFixed(2)}
          note={m.sharpe === null ? 'Needs 60 days' : 'Daily, no risk-free rate'}
        />
        <Tile
          name="Trades"
          value={String(m.trade_count)}
          note={m.win_rate === null ? undefined : `${percent(m.win_rate, 0)} won`}
        />
        <Tile
          name="Time in market"
          value={percent(m.exposure_time, 0)}
          note={`Turnover ${m.turnover.toFixed(1)}×`}
        />
        <Tile
          name="Total costs"
          value={money(
            costs.reduce((sum, [, v]) => sum + v, 0),
            { whole: true },
          )}
          note={costs.map(([k, v]) => `${k} ${Math.round(v).toLocaleString('en-AU')}`).join(', ')}
        />
      </dl>
      <EquityChart equity={run.equity} />
      <details className="pad" open>
        <summary>Trades ({run.trades.length})</summary>
        <div className="scroll" style={{ maxHeight: 260 }}>
          <table aria-label="Backtest trades">
            <thead>
              <tr>
                <th>Side</th>
                <th>Opened</th>
                <th className="num">At</th>
                <th>Closed</th>
                <th className="num">At</th>
                <th>Why</th>
                <th className="num">Before costs</th>
                <th className="num">Net</th>
              </tr>
            </thead>
            <tbody>
              {run.trades.map((t) => (
                <tr key={t.entry_time}>
                  <td>{t.side === 'buy' ? 'Long' : 'Short'}</td>
                  <td>{utcDate(t.entry_time)}</td>
                  <td className="num">{Number(t.entry_price).toFixed(decimals)}</td>
                  <td>{utcDate(t.exit_time)}</td>
                  <td className="num">{Number(t.exit_price).toFixed(decimals)}</td>
                  <td>{t.exit_reason}</td>
                  <td className="num">{money(t.gross, { sign: true })}</td>
                  <td className={`num ${tone(t.net)}`}>{money(t.net, { sign: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <div className="pad row wrap">
        <a className="button" href={`/api/backtests/${run.id}/trades.csv`} download>
          Download trades (CSV)
        </a>
        <a className="button" href={`/api/backtests/${run.id}/equity.csv`} download>
          Download equity (CSV)
        </a>
      </div>
      <details className="pad">
        <summary>Assumptions and data</summary>
        <ul className="stack muted" style={{ gap: 4, paddingTop: 8 }}>
          <li>Signals use completed bars and fill at the next bar’s open.</li>
          <li>If a stop and a target fall inside one bar, the stop is assumed to come first.</li>
          <li>Prices never gap and the market never closes, so real results would differ.</li>
          <li>
            “Before costs” already includes spread and slippage, because they are part of the fill price.
          </li>
          <li>
            {run.dataset.bars.toLocaleString('en-AU')} bars from {utcDate(run.dataset.first)} to{' '}
            {utcDate(run.dataset.last)}, {run.dataset.missing_bars} missing. {run.dataset.source}, mid prices.
          </li>
          <li>
            Strategy revision {run.strategy_revision}, engine {run.engine_version}, data{' '}
            {run.dataset.sha256.slice(0, 12)}
          </li>
        </ul>
      </details>
    </section>
  )
}

function Tile({ name, value, note, mark }: { name: string; value: string; note?: string; mark?: number }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd className={mark === undefined ? '' : tone(mark)}>
        {value}
        {note && <small>{note}</small>}
      </dd>
    </div>
  )
}

function Runs(props: {
  runs: BacktestSummary[]
  strategies: Strategy[]
  selected: string | null
  onSelect: (id: string) => void
}) {
  return (
    <section className="panel" aria-label="Compare runs">
      <h2 className="pad" style={{ paddingBottom: 4 }}>
        Compare runs
      </h2>
      <div className="scroll" style={{ maxHeight: 320 }}>
        <table>
          <thead>
            <tr>
              <th>Run</th>
              <th>Strategy</th>
              <th>Settings</th>
              <th>Market</th>
              <th className="num">Return</th>
              <th className="num">Buy and hold</th>
              <th className="num">Drawdown</th>
              <th className="num">Sharpe</th>
              <th className="num">Trades</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {props.runs.map((r) => (
              <tr key={r.id} aria-selected={r.id === props.selected}>
                <td>{when(r.created_at)}</td>
                <td>{props.strategies.find((s) => s.id === r.strategy_id)?.name ?? r.strategy_id}</td>
                <td>
                  {Object.entries(r.config.params)
                    .map(([name, v]) => `${words(name)} ${typeof v === 'boolean' ? (v ? 'yes' : 'no') : v}`)
                    .join(', ')}
                </td>
                <td>
                  {shortId(r.config.instrument_id)} {r.config.timeframe}
                </td>
                {r.metrics ? (
                  <>
                    <td className={`num ${tone(r.metrics.total_return)}`}>
                      {percent(r.metrics.total_return, 1, true)}
                    </td>
                    <td className="num">{percent(r.metrics.benchmark_return, 1, true)}</td>
                    <td className="num">{percent(r.metrics.max_drawdown)}</td>
                    <td className="num">{r.metrics.sharpe?.toFixed(2) ?? '–'}</td>
                    <td className="num">{r.metrics.trade_count}</td>
                  </>
                ) : (
                  <td colSpan={5} className="muted">
                    {r.status}
                  </td>
                )}
                <td className="num">
                  <button type="button" className="small" onClick={() => props.onSelect(r.id)}>
                    Open
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
