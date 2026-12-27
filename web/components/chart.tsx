'use client'

import { useQuery } from '@tanstack/react-query'
import {
  CandlestickSeries,
  createChart,
  createSeriesMarkers,
  HistogramSeries,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  LineSeries,
  LineStyle,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { COLOURS, chartOptions } from '@/lib/chart'
import {
  neverCame,
  useAccount,
  useAge,
  useFills,
  useInstrument,
  useListFailed,
  useOrders,
  useQuotes,
  useReferenceMarkets,
  useReferenceQuotes,
} from '@/lib/data'
import { percent, price, shortId, tone, utcDate, viewOnly, when } from '@/lib/format'
import { bollinger, ema, type Point, rsi, sma } from '@/lib/indicators'
import type { BarRow, Drawing, Instrument, ReferenceMarket, Timeframe } from '@/lib/types'
import { useWorkspace } from '@/lib/workspace'

const TIMEFRAMES: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1D': 86400,
}
const INDICATORS = {
  volume: 'Volume',
  sma20: 'SMA 20',
  ema50: 'EMA 50',
  bollinger: 'Bollinger',
  rsi: 'RSI 14',
} as const
type Indicator = keyof typeof INDICATORS
const PAGE = 500
const NO_DRAWINGS: Drawing[] = []

/** What the canvas needs to know about a market. View-only markets have no more than this. */
type Market = Pick<Instrument, 'id' | 'name' | 'currency' | 'decimals' | 'tick' | 'has_volume'>

const fetchBars = async (id: string, tf: string, limit: number, signal: AbortSignal, before?: number) => {
  const range = before === undefined ? '' : `&before=${before}`
  const path = viewOnly(id) ? '/reference/bars' : '/bars'
  const url = `${path}?id=${id}&tf=${tf}&limit=${limit}${range}`
  return (await api<{ bars: BarRow[] }>(url, 'GET', undefined, signal)).bars
}

/** Replaces the tail of `bars` with newer rows, which start at or before the last known bar. */
function merge(bars: BarRow[], latest: BarRow[]): BarRow[] {
  const from = latest[0]?.[0]
  return from === undefined ? bars : [...bars.filter((b) => b[0] < from), ...latest]
}

export function ChartPanel() {
  const { layout, update } = useWorkspace()
  const instrument = useInstrument(layout.instrument_id)
  const reference = useReferenceMarkets().find((m) => m.id === layout.instrument_id)
  const market: Market | undefined = instrument ?? reference
  const failed = useListFailed(layout.instrument_id)
  const [tool, setTool] = useState<Drawing['kind'] | null>(null)
  const drawings = layout.drawings[layout.instrument_id] ?? NO_DRAWINGS

  const setDrawings = useCallback(
    (next: Drawing[]) => update({ drawings: { ...layout.drawings, [layout.instrument_id]: next } }),
    [update, layout.drawings, layout.instrument_id],
  )
  const onDraw = useCallback(
    (drawing: Drawing) => {
      setDrawings([...drawings, drawing])
      setTool(null)
    },
    [drawings, setDrawings],
  )

  if (!market)
    return (
      <section className="panel chart-panel" aria-label="Chart">
        <p className="empty">
          {failed ? 'Could not load the list of markets. Trying again.' : 'Loading chart'}
        </p>
      </section>
    )
  const sizes = reference?.timeframes ?? (Object.keys(TIMEFRAMES) as Timeframe[])
  // The saved size is kept, so it comes back on the next market that has it.
  const timeframe = sizes.includes(layout.timeframe) ? layout.timeframe : '1D'
  const closesOnly = reference?.freshness === 'end_of_day'
  return (
    <section className="panel chart-panel" aria-label="Chart">
      <div className="chart-head">
        <h1>{shortId(market.id)}</h1>
        <span className="muted">{market.name}</span>
        <span className="tag">{instrument?.product_type ?? 'View only'}</span>
        <span className="tag">{market.currency}</span>
        {instrument && <Dealing instrument={instrument} />}
        {reference && <Reference market={reference} />}
      </div>
      <div className="chart-tools">
        {(Object.keys(TIMEFRAMES) as Timeframe[]).map((tf) => (
          <button
            type="button"
            className="quiet"
            key={tf}
            aria-pressed={timeframe === tf}
            disabled={!sizes.includes(tf)}
            title={sizes.includes(tf) ? undefined : 'This market has daily closes only'}
            onClick={() => update({ timeframe: tf })}
          >
            {tf}
          </button>
        ))}
        <span className="gap" />
        {(Object.keys(INDICATORS) as Indicator[]).map((name) => {
          const on = layout.indicators.includes(name)
          const missing = name === 'volume' && !market.has_volume
          return (
            <button
              type="button"
              className="quiet"
              key={name}
              aria-pressed={on && !missing}
              disabled={missing}
              title={missing ? 'This market has no volume data' : undefined}
              onClick={() =>
                update({
                  indicators: on ? layout.indicators.filter((i) => i !== name) : [...layout.indicators, name],
                })
              }
            >
              {INDICATORS[name]}
            </button>
          )
        })}
        <span className="gap" />
        <button
          type="button"
          className="quiet"
          aria-pressed={tool === 'level'}
          onClick={() => setTool(tool === 'level' ? null : 'level')}
        >
          Draw level
        </button>
        <button
          type="button"
          className="quiet"
          aria-pressed={tool === 'trend'}
          onClick={() => setTool(tool === 'trend' ? null : 'trend')}
        >
          Draw trendline
        </button>
        {drawings.length > 0 && (
          <button type="button" className="quiet" onClick={() => setDrawings(drawings.slice(0, -1))}>
            Remove last drawing
          </button>
        )}
        {tool && (
          <span className="faint">
            {tool === 'level' ? 'Click a price' : 'Click the start, then the end'}
          </span>
        )}
      </div>
      <Canvas
        // Series, precision and axis all depend on these, so a change starts a fresh chart.
        key={`${market.id} ${timeframe}`}
        instrument={market}
        timeframe={timeframe}
        closesOnly={closesOnly}
        indicators={layout.indicators}
        drawings={drawings}
        tool={tool}
        onDraw={onDraw}
      />
    </section>
  )
}

function Dealing({ instrument }: { instrument: Instrument }) {
  const { requestTicket } = useWorkspace()
  const quote = useQuotes([instrument.id]).data?.[instrument.id]
  const age = useAge()
  if (!quote) return null
  const { seconds, old } = age(quote)
  const stale = quote.stale || old
  return (
    <>
      <span className={tone(quote.day_change_pct.toFixed(2))}>
        {percent(quote.day_change_pct / 100, 2, true)} today
      </span>
      <span className={stale ? 'warn push' : 'faint push'} data-testid="quote-age">
        {stale ? 'Stale: ' : `Market ${quote.market_status}. `}
        {quote.source} quote, {Math.round(seconds)}s old
      </span>
      <button type="button" className="sell small" onClick={() => requestTicket({ side: 'sell' })}>
        Sell {price(quote.bid, instrument.decimals)}
      </button>
      <button type="button" className="buy small" onClick={() => requestTicket({ side: 'buy' })}>
        Buy {price(quote.ask, instrument.decimals)}
      </button>
    </>
  )
}

/** A real price, with where it came from and how old it is. Nothing here can start an order. */
function Reference({ market }: { market: ReferenceMarket }) {
  const quotes = useReferenceQuotes([market.id])
  const quote = quotes.data?.[market.id]
  const age = useAge()
  if (quotes.isError)
    return (
      <span className="warn push" data-testid="quote-age">
        Prices are not updating
      </span>
    )
  if (!quote) return null
  if (quote.as_of === null)
    return (
      <span className="warn push" data-testid="quote-age">
        No price: {quote.message}
      </span>
    )
  const daily = market.freshness === 'end_of_day'
  const { seconds, old } = age(quote)
  // A close is as old as its date, and the server judges that.
  const stale = quote.state === 'stale' || (!daily && old)
  const made = daily
    ? `close of ${utcDate(Date.parse(quote.as_of) / 1000)}`
    : `price, ${Math.round(seconds)}s old`
  const label = stale ? 'Stale: ' : daily ? 'End of day. ' : 'Live. '
  return (
    <>
      <strong>{price(quote.price, market.decimals)}</strong>
      {quote.change_pct !== null && (
        <span className={tone(quote.change_pct.toFixed(2))}>
          {percent(quote.change_pct / 100, 2, true)} {daily ? 'on the day before' : 'in 24 hours'}
        </span>
      )}
      {quote.bid !== null && (
        <span className="muted">
          Bid {price(quote.bid, market.decimals)}, ask {price(quote.ask, market.decimals)}
        </span>
      )}
      <span className={stale ? 'warn push' : 'faint push'} data-testid="quote-age">
        {label}
        {market.source} {made}
      </span>
    </>
  )
}

interface CanvasProps {
  instrument: Market
  timeframe: Timeframe
  /** One price a day: drawn as a line, because candles would invent a high and a low. */
  closesOnly: boolean
  indicators: string[]
  drawings: Drawing[]
  tool: Drawing['kind'] | null
  onDraw: (drawing: Drawing) => void
}

interface Handle {
  chart: IChartApi
  candles: ISeriesApi<'Candlestick'> | ISeriesApi<'Line'>
  markers: ISeriesMarkersPluginApi<Time>
  /** False once the chart is removed. Touching it after that schedules a draw that throws. */
  alive: boolean
}

function Canvas({ instrument, timeframe, closesOnly, indicators, drawings, tool, onDraw }: CanvasProps) {
  const box = useRef<HTMLDivElement>(null)
  const [handle, setHandle] = useState<Handle | null>(null)
  const [bars, setBars] = useState<BarRow[]>([])
  const [failed, setFailed] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const step = TIMEFRAMES[timeframe]
  const daily = timeframe === '1D'

  useEffect(() => {
    if (!box.current) return
    const chart = createChart(box.current, chartOptions(daily))
    const priceFormat = {
      type: 'price',
      precision: instrument.decimals,
      minMove: Number(instrument.tick),
    } as const
    const candles = closesOnly
      ? chart.addSeries(LineSeries, { color: COLOURS.position, lineWidth: 2, priceFormat })
      : chart.addSeries(CandlestickSeries, {
          upColor: COLOURS.up,
          downColor: COLOURS.down,
          wickUpColor: COLOURS.up,
          wickDownColor: COLOURS.down,
          borderVisible: false,
          priceFormat,
        })
    const onMove = (event: MouseEventParams) => setHover(event.time === undefined ? null : Number(event.time))
    chart.subscribeCrosshairMove(onMove)
    const made: Handle = { chart, candles, markers: createSeriesMarkers(candles), alive: true }
    setHandle(made)
    return () => {
      made.alive = false
      setHandle(null)
      chart.remove()
    }
  }, [daily, closesOnly, instrument.decimals, instrument.tick])

  // First page, then the forming bar every second.
  const initial = useQuery({
    queryKey: ['bars', instrument.id, timeframe],
    queryFn: ({ signal }) => fetchBars(instrument.id, timeframe, PAGE, signal),
    staleTime: 0,
    gcTime: 0,
  })
  useEffect(() => {
    if (initial.data) setBars((current) => (current.length ? merge(current, initial.data) : initial.data))
  }, [initial.data])
  const latest = useQuery({
    queryKey: ['latest-bars', instrument.id, timeframe],
    queryFn: ({ signal }) => fetchBars(instrument.id, timeframe, 3, signal),
    refetchInterval: closesOnly ? 60_000 : 1000,
    enabled: bars.length > 0,
  })
  useEffect(() => {
    if (latest.data) setBars((current) => (current.length ? merge(current, latest.data) : current))
  }, [latest.data])
  const stopped = initial.isError || neverCame(initial) || latest.isError
  useEffect(() => setFailed(stopped), [stopped])

  useEffect(() => {
    if (!handle) return
    handle.candles.setData(
      // The line reads `value` and the candles read the rest, so one shape serves both.
      bars.map(([time, open, high, low, close]) => ({
        time: time as UTCTimestamp,
        ...(closesOnly ? { value: close } : { open, high, low, close }),
      })) as never,
    )
  }, [handle, bars, closesOnly])

  // Older history as the user scrolls back.
  const first = bars[0]?.[0]
  const loading = useRef(false)
  useEffect(() => {
    if (!handle || first === undefined) return
    const scale = handle.chart.timeScale()
    const left = new AbortController()
    const onRange = async (range: { from: number } | null) => {
      if (!range || range.from > 20 || loading.current) return
      loading.current = true
      try {
        const older = await fetchBars(instrument.id, timeframe, PAGE, left.signal, first)
        if (!left.signal.aborted)
          setBars((current) => [...older.filter((b) => b[0] < (current[0]?.[0] ?? 0)), ...current])
      } catch {
        // Scrolling again retries.
      } finally {
        loading.current = false
      }
    }
    scale.subscribeVisibleLogicalRangeChange(onRange)
    return () => {
      left.abort()
      if (handle.alive) scale.unsubscribeVisibleLogicalRangeChange(onRange)
    }
  }, [handle, first, instrument.id, timeframe])

  useIndicators(handle, bars, indicators, instrument)
  useDealingMarks(handle, bars, instrument, step)
  useDrawings(handle, drawings, tool, onDraw, instrument)

  const shown = bars.find((b) => b[0] === hover) ?? bars.at(-1)
  return (
    <div className="chart-canvas" data-bars={bars.length} data-testid="chart">
      <div ref={box} style={{ cursor: tool ? 'crosshair' : undefined }} />
      <div className="chart-legend">
        {shown && (
          <span>
            {daily ? utcDate(shown[0]) : when(new Date(shown[0] * 1000).toISOString()).slice(0, -3)}
            {!closesOnly &&
              ` O ${price(shown[1], instrument.decimals)} H ${price(shown[2], instrument.decimals)} L ${price(shown[3], instrument.decimals)}`}{' '}
            C {price(shown[4], instrument.decimals)}
            {shown[5] !== null && ` V ${shown[5].toLocaleString('en-AU')}`}
          </span>
        )}
        {indicators.includes('sma20') && <Key colour={COLOURS.first} name="SMA 20" />}
        {indicators.includes('ema50') && <Key colour={COLOURS.second} name="EMA 50" />}
        {indicators.includes('bollinger') && <Key colour={COLOURS.ink} name="Bollinger 20, 2" />}
        {!shown && !failed && <span>Loading chart</span>}
        {failed && <span className="warn">Chart is not updating</span>}
      </div>
    </div>
  )
}

export function Key({ colour, name }: { colour: string; name: string }) {
  return (
    <span className="key">
      <i style={{ background: colour }} />
      {name}
    </span>
  )
}

const points = (data: Point[]) => data.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))

function useIndicators(handle: Handle | null, bars: BarRow[], active: string[], instrument: Market) {
  const series = useRef(new Map<string, ISeriesApi<'Line'> | ISeriesApi<'Histogram'>>())
  const names = active.filter((n) => n !== 'volume' || instrument.has_volume).join()

  // Create and remove series when the selection changes; data is set separately.
  useEffect(() => {
    if (!handle) return
    const { chart, candles } = handle
    const made = series.current
    const quiet = {
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    } as const
    for (const name of names.split(',')) {
      if (name === 'volume') {
        const volume = chart.addSeries(HistogramSeries, {
          priceScaleId: 'volume',
          priceFormat: { type: 'volume' },
          priceLineVisible: false,
          lastValueVisible: false,
          color: COLOURS.line,
        })
        volume.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } })
        made.set('volume', volume)
      } else if (name === 'sma20')
        made.set(name, chart.addSeries(LineSeries, { ...quiet, color: COLOURS.first }))
      else if (name === 'ema50')
        made.set(name, chart.addSeries(LineSeries, { ...quiet, color: COLOURS.second }))
      else if (name === 'bollinger') {
        const band = { ...quiet, lineWidth: 1, color: COLOURS.ink } as const
        made.set('upper', chart.addSeries(LineSeries, band))
        made.set('lower', chart.addSeries(LineSeries, band))
      } else if (name === 'rsi') {
        const line = chart.addSeries(
          LineSeries,
          { ...quiet, color: COLOURS.first, title: 'RSI 14', lastValueVisible: true },
          1,
        )
        for (const level of [30, 70])
          line.createPriceLine({
            price: level,
            color: COLOURS.line,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
          })
        chart.panes()[1]?.setHeight(90)
        made.set('rsi', line)
      }
    }
    candles.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: made.has('volume') ? 0.2 : 0.08 } })
    return () => {
      if (handle.alive) for (const s of made.values()) chart.removeSeries(s)
      made.clear()
    }
  }, [handle, names])

  useEffect(() => {
    const made = series.current
    if (!handle || made.size === 0) return
    made.get('volume')?.setData(bars.map((b) => ({ time: b[0] as UTCTimestamp, value: b[5] ?? 0 })))
    if (made.has('sma20')) made.get('sma20')?.setData(points(sma(bars, 20)))
    if (made.has('ema50')) made.get('ema50')?.setData(points(ema(bars, 50)))
    if (made.has('upper')) {
      const { upper, lower } = bollinger(bars)
      made.get('upper')?.setData(points(upper))
      made.get('lower')?.setData(points(lower))
    }
    if (made.has('rsi')) made.get('rsi')?.setData(points(rsi(bars)))
  }, [handle, bars, names])
}

/** Position, stop, target and working-order lines, plus a marker per fill. */
function useDealingMarks(handle: Handle | null, bars: BarRow[], instrument: Market, step: number) {
  const account = useAccount().data
  const orders = useOrders().data
  const fills = useFills().data
  const position = account?.positions.find((p) => p.instrument_id === instrument.id)
  const lines = [
    ...(position
      ? [
          {
            level: position.average_price,
            colour: COLOURS.position,
            title: `${position.side === 'buy' ? 'Long' : 'Short'} ${position.size}`,
          },
          ...(position.stop ? [{ level: position.stop, colour: COLOURS.down, title: 'Stop' }] : []),
          ...(position.target ? [{ level: position.target, colour: COLOURS.up, title: 'Target' }] : []),
        ]
      : []),
    ...(orders ?? [])
      .filter((o) => o.status === 'working' && o.instrument_id === instrument.id)
      .map((o) => ({
        level: o.price ?? '0',
        colour: COLOURS.second,
        title: `${o.side} ${o.size} ${o.order_type}`,
      })),
  ]
  const lineKey = JSON.stringify(lines)

  useEffect(() => {
    if (!handle) return
    const made = (JSON.parse(lineKey) as typeof lines).map((l) =>
      handle.candles.createPriceLine({
        price: Number(l.level),
        color: l.colour,
        title: l.title,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
      }),
    )
    return () => {
      if (handle.alive) for (const line of made) handle.candles.removePriceLine(line)
    }
  }, [handle, lineKey])

  const oldest = bars[0]?.[0] ?? 0
  useEffect(() => {
    if (!handle) return
    const mine = (fills ?? []).filter((f) => f.instrument_id === instrument.id)
    handle.markers.setMarkers(
      mine
        .map((f) => ({ fill: f, time: Math.floor(Date.parse(f.at) / 1000 / step) * step }))
        .filter((m) => m.time >= oldest)
        .sort((a, b) => a.time - b.time)
        .map(({ fill, time }) => ({
          time: time as UTCTimestamp,
          position: fill.side === 'buy' ? 'belowBar' : 'aboveBar',
          shape: fill.side === 'buy' ? 'arrowUp' : 'arrowDown',
          color: fill.side === 'buy' ? COLOURS.up : COLOURS.down,
          text: `${fill.side === 'buy' ? 'B' : 'S'} ${fill.size}`,
        })),
    )
  }, [handle, fills, instrument.id, step, oldest])
}

function useDrawings(
  handle: Handle | null,
  drawings: Drawing[],
  tool: Drawing['kind'] | null,
  onDraw: (drawing: Drawing) => void,
  instrument: Market,
) {
  useEffect(() => {
    if (!handle) return
    const { chart, candles } = handle
    const undo = drawings.map((d) => {
      if (d.kind === 'level') {
        const line = candles.createPriceLine({
          price: Number(d.points[0]?.[1]),
          color: COLOURS.drawing,
          lineWidth: 1,
        })
        return () => candles.removePriceLine(line)
      }
      const line = chart.addSeries(LineSeries, {
        color: COLOURS.drawing,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      })
      line.setData(points(d.points.map(([time, value]) => ({ time, value: Number(value) }))))
      return () => chart.removeSeries(line)
    })
    return () => {
      if (handle.alive) for (const remove of undo) remove()
    }
  }, [handle, drawings])

  useEffect(() => {
    if (!handle || !tool) return
    let start: Drawing['points'][number] | null = null
    const onClick = (event: MouseEventParams) => {
      if (!event.point) return
      // The space right of the last bar has no time. A level does not need one; a trendline does.
      const time = event.time === undefined ? null : Number(event.time)
      if (time === null && tool === 'trend') return
      const value = handle.candles.coordinateToPrice(event.point.y)
      if (value === null) return
      const tick = Number(instrument.tick)
      const point: Drawing['points'][number] = [
        time ?? Math.floor(Date.now() / 1000),
        (Math.round(value / tick) * tick).toFixed(instrument.decimals),
      ]
      const id = crypto.randomUUID()
      if (tool === 'level') onDraw({ id, kind: 'level', points: [point] })
      else if (!start || start[0] === point[0]) start = point
      else onDraw({ id, kind: 'trend', points: [start, point].sort((a, b) => a[0] - b[0]) })
    }
    handle.chart.subscribeClick(onClick)
    return () => {
      if (handle.alive) handle.chart.unsubscribeClick(onClick)
    }
  }, [handle, tool, onDraw, instrument])
}
