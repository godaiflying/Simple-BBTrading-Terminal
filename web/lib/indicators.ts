import type { BarRow } from './types'

export interface Point {
  time: number
  value: number
}
const CLOSE = 4

export function sma(bars: BarRow[], length: number): Point[] {
  const out: Point[] = []
  let sum = 0
  bars.forEach((bar, i) => {
    sum += bar[CLOSE]
    const old = bars[i - length]
    if (old) sum -= old[CLOSE]
    if (i >= length - 1) out.push({ time: bar[0], value: sum / length })
  })
  return out
}

/** Seeded with the simple average of the first `length` closes. */
export function ema(bars: BarRow[], length: number): Point[] {
  const seed = sma(bars.slice(0, length), length)[0]
  if (!seed) return []
  const out = [seed]
  const weight = 2 / (length + 1)
  let value = seed.value
  for (const bar of bars.slice(length)) {
    value += (bar[CLOSE] - value) * weight
    out.push({ time: bar[0], value })
  }
  return out
}

export function bollinger(bars: BarRow[], length = 20, width = 2): { upper: Point[]; lower: Point[] } {
  const upper: Point[] = []
  const lower: Point[] = []
  for (const mean of sma(bars, length)) {
    const i = length - 1 + upper.length
    const window = bars.slice(i - length + 1, i + 1)
    const sd = Math.sqrt(window.reduce((s, b) => s + (b[CLOSE] - mean.value) ** 2, 0) / length)
    upper.push({ time: mean.time, value: mean.value + width * sd })
    lower.push({ time: mean.time, value: mean.value - width * sd })
  }
  return { upper, lower }
}

/** Wilder's RSI. */
export function rsi(bars: BarRow[], length = 14): Point[] {
  const out: Point[] = []
  let gain = 0
  let loss = 0
  for (let i = 1; i < bars.length; i++) {
    const bar = bars[i] as BarRow
    const change = bar[CLOSE] - (bars[i - 1] as BarRow)[CLOSE]
    const up = Math.max(change, 0)
    const down = Math.max(-change, 0)
    if (i <= length) {
      gain += up / length
      loss += down / length
    } else {
      gain = (gain * (length - 1) + up) / length
      loss = (loss * (length - 1) + down) / length
    }
    if (i >= length) out.push({ time: bar[0], value: gain + loss === 0 ? 50 : (100 * gain) / (gain + loss) })
  }
  return out
}
