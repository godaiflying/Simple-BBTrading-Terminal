'use client'

import {
  createChart,
  type ISeriesApi,
  LineSeries,
  type MouseEventParams,
  type UTCTimestamp,
} from 'lightweight-charts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { COLOURS, chartOptions } from '@/lib/chart'
import { money, percent, utcDate } from '@/lib/format'
import type { Backtest } from '@/lib/types'
import { Key } from './chart'

/** Equity against the benchmark, with drawdown in its own pane so neither needs a second axis. */
export function EquityChart({ equity }: { equity: NonNullable<Backtest['equity']> }) {
  const box = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const rows = useMemo(() => {
    let peak = Number.NEGATIVE_INFINITY
    return equity.map(([time, strategy, benchmark]) => {
      peak = Math.max(peak, strategy)
      return { time, strategy, benchmark, drawdown: strategy / peak - 1 }
    })
  }, [equity])

  useEffect(() => {
    if (!box.current) return
    const chart = createChart(box.current, chartOptions(true))
    const quiet = { lineWidth: 2, priceLineVisible: false, lastValueVisible: false } as const
    const aud = { type: 'custom', formatter: (v: number) => money(v, { whole: true }) } as const
    const share = { type: 'custom', minMove: 0.0001, formatter: (v: number) => percent(v, 1) } as const
    const benchmark = chart.addSeries(LineSeries, { ...quiet, color: COLOURS.second, priceFormat: aud })
    const strategy = chart.addSeries(LineSeries, { ...quiet, color: COLOURS.first, priceFormat: aud })
    const drawdown = chart.addSeries(
      LineSeries,
      { ...quiet, color: COLOURS.first, lineWidth: 1, priceFormat: share },
      1,
    )
    const fill = (s: ISeriesApi<'Line'>, key: 'strategy' | 'benchmark' | 'drawdown') =>
      s.setData(rows.map((r) => ({ time: r.time as UTCTimestamp, value: r[key] })))
    fill(benchmark, 'benchmark')
    fill(strategy, 'strategy')
    fill(drawdown, 'drawdown')
    chart.panes()[1]?.setHeight(120)
    drawdown.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.08 } })
    chart.timeScale().fitContent()
    chart.subscribeCrosshairMove((e: MouseEventParams) =>
      setHover(e.time === undefined ? null : Number(e.time)),
    )
    return () => chart.remove()
  }, [rows])

  const shown = rows.find((r) => r.time === hover) ?? rows.at(-1)
  return (
    <figure style={{ margin: 0 }}>
      {shown && (
        <figcaption className="row wrap pad" style={{ paddingBottom: 6 }}>
          <span className="muted">{utcDate(shown.time)}</span>
          <span className="key">
            <Key colour={COLOURS.first} name="Strategy" /> <b>{money(shown.strategy)}</b>
          </span>
          <span className="key">
            <Key colour={COLOURS.second} name="Buy and hold, same size" /> <b>{money(shown.benchmark)}</b>
          </span>
          <span className="muted">
            Drawdown (lower pane) <b>{percent(shown.drawdown)}</b>
          </span>
        </figcaption>
      )}
      <div className="curve" ref={box} />
    </figure>
  )
}
