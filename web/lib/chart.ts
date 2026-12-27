import {
  ColorType,
  type DeepPartial,
  TickMarkType,
  type Time,
  type TimeChartOptions,
} from 'lightweight-charts'
import { utcDate } from './format'

/** Validated against the panel colour for lightness, contrast and colour-vision separation. */
export const COLOURS = {
  up: '#2f9e8a',
  down: '#e0604c',
  first: '#4f8fe8',
  second: '#d08a2e',
  ink: '#a3b5c2',
  grid: '#1b2833',
  line: '#22313d',
  panel: '#111a22',
  position: '#e4ecf1',
  drawing: '#b69cf0',
}

const zone = { timeZone: 'Australia/Sydney', hourCycle: 'h23' } as const
const time = new Intl.DateTimeFormat('en-AU', { ...zone, hour: '2-digit', minute: '2-digit' })
const day = new Intl.DateTimeFormat('en-AU', { ...zone, day: 'numeric', month: 'short' })
const full = new Intl.DateTimeFormat('en-AU', {
  ...zone,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
const utcDay = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short' })
const month = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', month: 'short' })
const year = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', year: 'numeric' })

/** Intraday axes read in Sydney time. Daily bars are UTC days and read as dates. */
export function chartOptions(daily: boolean): DeepPartial<TimeChartOptions> {
  const at = (t: Time) => new Date(Number(t) * 1000)
  return {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: COLOURS.panel },
      textColor: COLOURS.ink,
      fontFamily: '"IBM Plex Sans Condensed", system-ui, sans-serif',
      fontSize: 12,
      panes: { separatorColor: COLOURS.line, separatorHoverColor: COLOURS.line },
    },
    grid: { vertLines: { color: COLOURS.grid }, horzLines: { color: COLOURS.grid } },
    rightPriceScale: { borderColor: COLOURS.line },
    timeScale: {
      borderColor: COLOURS.line,
      rightOffset: 4,
      timeVisible: !daily,
      secondsVisible: false,
      tickMarkFormatter: (t: Time, type: TickMarkType) => {
        if (type === TickMarkType.Year) return year.format(at(t))
        if (type === TickMarkType.Month) return month.format(at(t))
        if (type === TickMarkType.DayOfMonth) return (daily ? utcDay : day).format(at(t))
        return time.format(at(t))
      },
    },
    localization: {
      timeFormatter: (t: Time) => (daily ? utcDate(Number(t)) : `${full.format(at(t))} Sydney`),
    },
  }
}
