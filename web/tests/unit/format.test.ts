import {
  clock,
  money,
  nudge,
  percent,
  price,
  shortId,
  tone,
  utcDate,
  utcDay,
  viewOnly,
  when,
  words,
} from '@/lib/format'

test.each([
  ['1234.5', {}, 'A$1,234.50'],
  [-3, {}, '−A$3.00'],
  [3, { sign: true }, '+A$3.00'],
  [0, { sign: true }, 'A$0.00'],
  ['1234.56', { whole: true }, 'A$1,235'],
])('money(%s, %j) is %s', (value, options, text) => expect(money(value, options)).toBe(text))

test('price keeps the decimals of the market and shows a dash for none', () => {
  expect(price('8000', 1)).toBe('8,000.0')
  expect(price(0.68214, 5)).toBe('0.68214')
  expect(price(null, 2)).toBe('–')
})

test('percent shows direction without relying on colour', () => {
  expect(percent(0.1234)).toBe('12.3%')
  expect(percent(-0.05, 2, true)).toBe('−5.00%')
  expect(percent(0.05, 0, true)).toBe('+5%')
  expect(percent(0, 1, true)).toBe('0.0%')
  expect(percent(null)).toBe('–')
})

test('times are shown in Sydney and daily bars in UTC', () => {
  // 14:30 UTC on 5 January is 01:30 on the 6th in Sydney.
  expect(when('2026-01-05T14:30:15Z')).toMatch(/6 Jan.*01:30:15/)
  expect(clock(new Date('2026-01-05T14:30:15Z'))).toMatch(/Tue.*01:30:15.*AEDT/)
  expect(utcDate(Date.UTC(2026, 0, 5, 23) / 1000)).toMatch(/5 Jan 2026/)
  expect(utcDay('2026-01-05T23:00:00Z')).toBe('5 Jan')
})

test('small text helpers', () => {
  expect([tone('1'), tone(-1), tone(0)]).toEqual(['up', 'down', ''])
  expect(shortId('SYN:GOLD')).toBe('GOLD')
  expect(shortId('REF:NDX')).toBe('NDX')
  expect([viewOnly('REF:NDX'), viewOnly('SYN:GOLD')]).toEqual([true, false])
  expect(words('daily_loss_limit')).toBe('daily loss limit')
})

test.each([
  ['0.1', '0.1', 1, '0.1', '0.2'],
  ['0.7', '0.1', 1, '0.1', '0.8'], // 0.7 + 0.1 is 0.7999999999999999 in floating point
  ['0.1', '0.1', -1, '0.1', '0.1'],
  ['', '1', 1, '1', '1'],
  ['5', '1', -1, '1', '4'],
] as const)('nudge(%s by %s, %i, minimum %s) is %s', (value, step, direction, minimum, result) =>
  expect(nudge(value, step, direction, minimum)).toBe(result),
)
