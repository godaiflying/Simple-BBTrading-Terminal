/** Records what the app asks the chart library to draw. Any use after `remove()` throws, as the real one does. */
export enum ColorType {
  Solid = 'solid',
}
export enum LineStyle {
  Dashed = 2,
}
export enum TickMarkType {
  Year = 0,
  Month = 1,
  DayOfMonth = 2,
  Time = 3,
}
export const CandlestickSeries = 'Candlestick'
export const HistogramSeries = 'Histogram'
export const LineSeries = 'Line'

type Handler = (event: any) => unknown

export class FakeSeries {
  data: any[] = []
  lines: any[] = []
  scale: any[] = []
  markers: any[] = []
  constructor(
    readonly chart: FakeChart,
    readonly kind: string,
    readonly options: any,
    readonly pane: number,
  ) {}
  setData(data: any[]) {
    this.chart.use()
    this.data = data
  }
  createPriceLine(line: any) {
    this.chart.use()
    this.lines.push(line)
    return line
  }
  removePriceLine(line: any) {
    this.chart.use()
    this.lines = this.lines.filter((l) => l !== line)
  }
  priceScale() {
    return { applyOptions: (o: any) => this.scale.push(o) }
  }
  /** One pixel is one point, measured down from 10,000. Off the chart there is no price. */
  coordinateToPrice(y: number) {
    return y < 0 ? null : 10_000 - y
  }
}

export class FakeChart {
  series: FakeSeries[] = []
  removed = false
  fitted = false
  heights: Record<number, number> = {}
  crosshair = new Set<Handler>()
  click = new Set<Handler>()
  range = new Set<Handler>()
  constructor(readonly options: any) {}
  use() {
    if (this.removed) throw new Error('Object is disposed')
  }
  addSeries(kind: string, options: any, pane = 0) {
    this.use()
    const series = new FakeSeries(this, kind, options, pane)
    this.series.push(series)
    return series
  }
  removeSeries(series: FakeSeries) {
    this.use()
    this.series = this.series.filter((s) => s !== series)
  }
  panes() {
    const count = Math.max(...this.series.map((s) => s.pane)) + 1
    return Array.from({ length: count }, (_, i) => ({ setHeight: (h: number) => (this.heights[i] = h) }))
  }
  timeScale() {
    this.use()
    return {
      fitContent: () => (this.fitted = true),
      subscribeVisibleLogicalRangeChange: (h: Handler) => this.range.add(h),
      unsubscribeVisibleLogicalRangeChange: (h: Handler) => this.range.delete(h),
    }
  }
  subscribeCrosshairMove = (h: Handler) => this.crosshair.add(h)
  subscribeClick = (h: Handler) => this.click.add(h)
  unsubscribeClick(h: Handler) {
    this.use()
    this.click.delete(h)
  }
  remove() {
    this.use()
    this.removed = true
  }
  /** What a person does with the mouse. */
  fire(kind: 'crosshair' | 'click' | 'range', event: any) {
    return Promise.all([...this[kind]].map((h) => h(event)))
  }
  line(title: string) {
    return this.series.flatMap((s) => s.lines).find((l) => l.title === title)
  }
}

export const charts: FakeChart[] = []
export const chart = () => {
  const live = charts.filter((c) => !c.removed)
  if (live.length !== 1) throw new Error(`Expected one live chart, found ${live.length}`)
  return live[0] as FakeChart
}
export const createChart = (_box: HTMLElement, options: any) => {
  const made = new FakeChart(options)
  charts.push(made)
  return made
}
export const createSeriesMarkers = (series: FakeSeries) => ({
  setMarkers(markers: any[]) {
    series.chart.use()
    series.markers = markers
  },
})
