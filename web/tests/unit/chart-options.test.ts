import { type TickMarkFormatter, TickMarkType, type Time } from 'lightweight-charts'
import { chartOptions } from '@/lib/chart'

// 14:30 UTC on 5 January 2026 is 01:30 on the 6th in Sydney.
const at = (Date.UTC(2026, 0, 5, 14, 30) / 1000) as Time
const tick = (daily: boolean, type: TickMarkType) => {
  const format = chartOptions(daily).timeScale?.tickMarkFormatter as TickMarkFormatter
  return format(at, type, 'en-AU')
}

test('intraday axes read in Sydney time, daily ones in UTC dates', () => {
  expect(tick(false, TickMarkType.Time)).toBe('01:30')
  expect(tick(false, TickMarkType.DayOfMonth)).toMatch(/^6 Jan/)
  expect(tick(true, TickMarkType.DayOfMonth)).toMatch(/^5 Jan/)
  expect(tick(true, TickMarkType.Month)).toMatch(/^Jan/)
  expect(tick(true, TickMarkType.Year)).toBe('2026')
})

test('the crosshair label says which time it is', () => {
  const label = (daily: boolean) =>
    (chartOptions(daily).localization as { timeFormatter: (t: Time) => string }).timeFormatter(at)
  expect(label(false)).toMatch(/6 Jan 2026.*01:30 Sydney/)
  expect(label(true)).toMatch(/5 Jan 2026$/)
  expect(chartOptions(true).timeScale?.timeVisible).toBe(false)
})
