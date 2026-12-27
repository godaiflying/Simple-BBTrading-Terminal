import { execFile } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { checkAll, ENDPOINTS, PAGES, probe, type Result } from '@/monitor/check'
import { changes, main, notify, parse, report, USAGE, watch } from '@/monitor/cli'

jest.mock('node:child_process', () => ({ execFile: jest.fn() }))
jest.mock('node:timers/promises', () => ({ setTimeout: jest.fn() }))

const BASE = 'http://test'
const requests: [method: string, path: string][] = []
let broken: Record<string, number | Error> = {}
let answers: Record<string, unknown> = {}

const openapi = (endpoints: string[]) => {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const e of endpoints) {
    const [method, path] = e.split(' ') as [string, string]
    paths[path] = { ...paths[path], [method.toLowerCase()]: {} }
  }
  return { paths }
}

beforeEach(() => {
  requests.length = 0
  broken = {}
  answers = {
    '/api/status': { worker: { ok: true } },
    '/api/backtests': [
      { id: 'old', status: 'failed' },
      { id: 'bt-9', status: 'succeeded' },
    ],
    '/api/openapi.json': openapi(ENDPOINTS),
  }
  jest.mocked(execFile).mockReset()
  jest.mocked(sleep).mockReset()
  AbortSignal.timeout ??= () => new AbortController().signal
  globalThis.fetch = (async (url: string, { method }: { method: string }) => {
    const path = new URL(url).pathname
    requests.push([method, path])
    const fault = broken[path]
    if (fault instanceof Error) throw fault
    const status = fault ?? (method === 'OPTIONS' ? 405 : 200)
    return {
      status,
      ok: status < 400,
      json: async () => answers[path],
      arrayBuffer: async () => new ArrayBuffer(0),
    }
  }) as any
})
const downs = (results: Result[]) => results.filter((r) => r.state === 'down').map((r) => [r.name, r.detail])

test('a healthy terminal passes, and no write is ever sent', async () => {
  const results = await checkAll(BASE)
  expect(downs(results)).toEqual([])
  expect(results).toHaveLength(PAGES.length + ENDPOINTS.length + 2)
  expect(new Set(requests.map(([method]) => method))).toEqual(new Set(['GET', 'OPTIONS']))
  expect(requests).toContainEqual(['GET', '/api/backtests/bt-9/equity.csv'])
  expect(requests).toContainEqual(['OPTIONS', '/api/accounts/paper/orders/none/cancel'])
})

test('without a finished backtest its endpoints are skipped, not failed', async () => {
  answers['/api/backtests'] = []
  const skipped = (await checkAll(BASE)).filter((r) => r.state === 'skipped')
  expect(skipped.map((r) => r.detail)).toEqual(Array(2).fill('needs a finished backtest'))
})

test.each([
  ['an error', 500, 'answered 500'],
  ['a refused connection', new TypeError('fetch failed'), 'could not connect'],
  ['silence', Object.assign(new Error('slow'), { name: 'TimeoutError' }), 'no answer in 5s'],
])('%s means down', async (_, fault, detail) => {
  broken['/api/alerts'] = fault
  expect(await probe(BASE, 'GET /api/alerts', null)).toEqual({
    name: 'GET /api/alerts',
    state: 'down',
    detail,
  })
})

test('a write endpoint that is missing is down', async () => {
  broken['/api/drafts/none/dismiss'] = 404
  expect((await probe(BASE, 'POST /api/drafts/{draft_id}/dismiss', null)).state).toBe('down')
})

test('endpoints that are new or gone are both reported', async () => {
  answers['/api/openapi.json'] = openapi([...ENDPOINTS.filter((e) => e !== 'GET /api/bars'), 'GET /api/news'])
  expect(downs(await checkAll(BASE))).toEqual([
    ['GET /api/news', 'new: add it to web/monitor/check.ts'],
    ['GET /api/bars', 'gone from the API'],
  ])
})

test('a stopped worker is reported even though every endpoint answers', async () => {
  answers['/api/status'] = { worker: { ok: false } }
  expect(downs(await checkAll(BASE))).toEqual([
    ['Background worker', 'not running: stops and orders will not trigger'],
  ])
})

test('with the whole terminal off everything is down', async () => {
  globalThis.fetch = (async () => Promise.reject(new TypeError('fetch failed'))) as any
  const results = await checkAll(BASE)
  expect(results.filter((r) => r.state === 'up')).toEqual([])
  expect(downs(results)).toContainEqual(['Endpoint list', 'the API did not list its endpoints'])
  expect(downs(results)).toContainEqual(['Background worker', 'unknown'])
})

test('arguments', () => {
  expect(parse([])).toEqual({ base: 'http://localhost:3100', every: null })
  expect(parse(['http://x:1/', '--watch'])).toEqual({ base: 'http://x:1', every: 30 })
  expect(parse(['--watch', '60', 'https://y'])).toEqual({ base: 'https://y', every: 60 })
  expect(parse(['--watch', '1'])).toBeNull()
  expect(parse(['--wach'])).toBeNull()
})

const up = (name: string): Result => ({ name, state: 'up', detail: '1 ms' })
const gone = (name: string): Result => ({ name, state: 'down', detail: 'answered 500' })

test('the report lists each result and counts them', () => {
  expect(report([up('a'), gone('b'), { name: 'c', state: 'skipped', detail: 'later' }])).toBe(
    'ok    a  (1 ms)\nDOWN  b  (answered 500)\nskip  c  (later)\n\n1 up, 1 down, 1 skipped',
  )
})

test('only differences are reported between checks', () => {
  expect(changes([up('a'), gone('b')], [gone('a'), up('b')])).toEqual(['DOWN  a  (answered 500)', 'BACK  b'])
  expect(changes([gone('a')], [gone('a')])).toEqual([])
})

describe('notifications', () => {
  const real = process.platform
  const on = (platform: string) => Object.defineProperty(process, 'platform', { value: platform })
  afterEach(() => on(real))

  test('go to the desktop on a Mac, with the text kept out of the script', () => {
    on('darwin')
    notify(['DOWN  a'])
    notify(['DOWN  a', 'DOWN  b'])
    const calls = jest.mocked(execFile).mock.calls as any[]
    expect(calls.map((c) => c[1][2])).toEqual(['DOWN  a', '2 changes. First: DOWN  a'])
    expect(calls[0][1][1]).not.toContain('DOWN')
    expect(() => calls[0][2](new Error('no display'))).not.toThrow()
  })

  test('are skipped elsewhere', () => {
    on('linux')
    notify(['DOWN  a'])
    expect(execFile).not.toHaveBeenCalled()
  })

  test('watching reports a failure once, then the recovery', async () => {
    on('darwin')
    const printed: string[] = []
    let round = 0
    jest.mocked(sleep).mockImplementation(async () => {
      round++
      broken = round === 2 || round === 3 ? { '/api/alerts': 500 } : {}
      if (round === 5) throw new Error('stop')
    })
    await expect(watch(BASE, 30, (line) => printed.push(line))).rejects.toThrow('stop')
    expect(sleep).toHaveBeenCalledWith(30_000)
    // GET /api/alerts fails, and so does the OPTIONS probe for creating one.
    expect(printed.slice(1).map((l) => l.split('  ').slice(1, 3).join(' '))).toEqual([
      'DOWN GET /api/alerts',
      'DOWN POST /api/alerts',
      'BACK GET /api/alerts',
      'BACK POST /api/alerts',
    ])
    expect(execFile).toHaveBeenCalledTimes(2)
  })

  test('watching says so at once when something is already down', async () => {
    on('darwin')
    broken = { '/api/alerts': 500 }
    jest.mocked(sleep).mockRejectedValue(new Error('stop'))
    await expect(main(['--watch', BASE], () => {})).rejects.toThrow('stop')
    expect(execFile).toHaveBeenCalledTimes(1)
  })
})

test('an endpoint list that answers with an error is reported', async () => {
  broken['/api/openapi.json'] = 500
  expect(downs(await checkAll(BASE))).toEqual([['Endpoint list', 'the API did not list its endpoints']])
})

test('prints to the terminal unless told otherwise', async () => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => {})
  await main(['--help'])
  expect(log).toHaveBeenCalledWith(USAGE)
  jest.mocked(sleep).mockRejectedValue(new Error('stop'))
  await expect(watch(BASE, 30)).rejects.toThrow('stop')
  expect(log.mock.lastCall?.[0]).toContain('0 down')
})

test('the exit code says whether anything is down', async () => {
  const print = jest.fn()
  expect(await main([BASE], print)).toBe(0)
  broken['/api/health'] = 503
  expect(await main([BASE], print)).toBe(1)
  expect(print.mock.lastCall[0]).toContain('DOWN  GET /api/health  (answered 503)')
  expect(await main(['what'], print)).toBe(2)
  expect(print).toHaveBeenLastCalledWith(USAGE)
})
