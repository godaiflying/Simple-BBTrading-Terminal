import { bollinger, ema, rsi, sma } from '@/lib/indicators'
import type { BarRow } from '@/lib/types'

const closes = (...values: number[]): BarRow[] => values.map((c, i) => [i, c, c, c, c, 1])

test('sma averages the last closes and starts once there are enough', () => {
  expect(sma(closes(1, 2, 3, 4), 2)).toEqual([
    { time: 1, value: 1.5 },
    { time: 2, value: 2.5 },
    { time: 3, value: 3.5 },
  ])
  expect(sma(closes(1), 2)).toEqual([])
})

test('ema is seeded with the simple average', () => {
  // Weight 2/3: 1.5, then 1.5 + (6 - 1.5) * 2/3.
  expect(ema(closes(1, 2, 6), 2).map((p) => p.value)).toEqual([1.5, 4.5])
  expect(ema(closes(1), 2)).toEqual([])
})

test('bollinger bands sit two standard deviations either side of the mean', () => {
  const { upper, lower } = bollinger(closes(1, 3), 2)
  expect([upper, lower]).toEqual([[{ time: 1, value: 4 }], [{ time: 1, value: 0 }]])
  expect(bollinger(closes(1, 2))).toEqual({ upper: [], lower: [] })
})

test('rsi follows Wilder and is 50 when nothing moves', () => {
  // Average gain 1, loss 0.5; then (1 + 0) / 2 and (0.5 + 1) / 2.
  const values = rsi(closes(10, 12, 11, 10), 2).map((p) => p.value)
  expect(values[0]).toBeCloseTo(66.667, 2)
  expect(values[1]).toBeCloseTo(40, 5)
  expect(rsi(closes(5, 5, 5), 2)[0]?.value).toBe(50)
  expect(rsi(closes(5, 6, 7), 2)[0]?.value).toBe(100)
})
