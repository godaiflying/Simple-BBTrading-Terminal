const SYDNEY = 'Australia/Sydney'

const moneyFormat = new Intl.NumberFormat('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const wholeFormat = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 0 })

/** A$ amount. Signed amounts carry + or −, so gains and losses never rely on colour. */
export function money(value: string | number, options: { sign?: boolean; whole?: boolean } = {}): string {
  const n = Number(value)
  const sign = n < 0 ? '−' : options.sign && n > 0 ? '+' : ''
  return `${sign}A$${(options.whole ? wholeFormat : moneyFormat).format(Math.abs(n))}`
}

export function price(value: string | number | null, decimals: number): string {
  if (value === null) return '–'
  return Number(value).toLocaleString('en-AU', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

export function percent(fraction: number | null, digits = 1, sign = false): string {
  if (fraction === null) return '–'
  const text = `${Math.abs(fraction * 100).toFixed(digits)}%`
  return `${fraction < 0 ? '−' : sign && fraction > 0 ? '+' : ''}${text}`
}

const dateTime = new Intl.DateTimeFormat('en-AU', {
  timeZone: SYDNEY,
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})
export const when = (iso: string) => dateTime.format(new Date(iso))

const clockFormat = new Intl.DateTimeFormat('en-AU', {
  timeZone: SYDNEY,
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'short',
})
export const clock = (date: Date) => clockFormat.format(date)

const barDate = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
/** Daily bars are UTC days, so they are labelled in UTC. */
export const utcDate = (seconds: number) => barDate.format(new Date(seconds * 1000))

const barDay = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short' })
/** The same without the year, for narrow places. */
export const utcDay = (iso: string) => barDay.format(new Date(iso))

export const tone = (value: string | number) => (Number(value) > 0 ? 'up' : Number(value) < 0 ? 'down' : '')
export const shortId = (id: string) => id.replace(/^(SYN|REF):/, '')
/** Real markets that are for looking at only. The server refuses to deal on them too. */
export const viewOnly = (id: string) => id.startsWith('REF:')
export const words = (text: string) => text.replaceAll('_', ' ')

/** Moves a decimal string by whole steps without floating-point residue. */
export function nudge(value: string, step: string, direction: 1 | -1, minimum: string): string {
  const places = step.split('.')[1]?.length ?? 0
  const scale = 10 ** places
  const units = Math.round(Number(value || 0) * scale) + direction * Math.round(Number(step) * scale)
  return (Math.max(units, Math.round(Number(minimum) * scale)) / scale).toFixed(places)
}
