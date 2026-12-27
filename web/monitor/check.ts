/** Every endpoint the terminal needs. The check fails if the running API has one that is missing here. */
export const ENDPOINTS = [
  'GET /api/health',
  'GET /api/status',
  'GET /api/connections',
  'POST /api/connections/{connection_id}/test',
  'PUT /api/simulated-outage',
  'GET /api/instruments',
  'GET /api/quotes',
  'GET /api/bars',
  'GET /api/reference/markets',
  'GET /api/reference/quotes',
  'GET /api/reference/bars',
  'GET /api/watchlists',
  'POST /api/watchlists',
  'PUT /api/watchlists/{watchlist_id}',
  'DELETE /api/watchlists/{watchlist_id}',
  'GET /api/layout',
  'PUT /api/layout',
  'GET /api/accounts/{account_id}',
  'GET /api/accounts/{account_id}/orders',
  'GET /api/accounts/{account_id}/fills',
  'POST /api/accounts/{account_id}/orders/preview',
  'POST /api/accounts/{account_id}/orders',
  'PUT /api/accounts/{account_id}/orders/{order_id}',
  'POST /api/accounts/{account_id}/orders/{order_id}/cancel',
  'PUT /api/accounts/{account_id}/positions/{position_id}/exits',
  'POST /api/accounts/{account_id}/positions/{position_id}/close',
  'GET /api/accounts/{account_id}/risk-limits',
  'PUT /api/accounts/{account_id}/risk-limits',
  'GET /api/accounts/{account_id}/activity',
  'GET /api/accounts/{account_id}/activity.csv',
  'GET /api/alerts',
  'POST /api/alerts',
  'POST /api/alerts/{alert_id}/acknowledge',
  'DELETE /api/alerts/{alert_id}',
  'GET /api/drafts',
  'POST /api/drafts',
  'POST /api/drafts/{draft_id}/dismiss',
  'GET /api/strategies',
  'POST /api/backtests',
  'GET /api/backtests',
  'GET /api/backtests/{backtest_id}',
  'POST /api/backtests/{backtest_id}/cancel',
  'GET /api/backtests/{backtest_id}/{table}.csv',
]
export const PAGES = ['/', '/portfolio', '/alerts', '/lab', '/connections']

export interface Result {
  name: string
  state: 'up' | 'down' | 'skipped'
  detail: string
}

const TIMEOUT_MS = 5000
/** Few enough at once that checking does not slow the terminal down. */
const AT_ONCE = 5
const QUERY: Record<string, string> = {
  '/api/quotes': '?ids=SYN:AUX200',
  '/api/bars': '?id=SYN:AUX200&limit=1',
  '/api/reference/quotes': '?ids=REF:BTCUSD,REF:NDX',
  '/api/reference/bars': '?id=REF:BTCUSD&tf=1h&limit=1',
}

async function request(url: string, method: string): Promise<Response> {
  return fetch(url, { method, signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' })
}

function reason(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') return `no answer in ${TIMEOUT_MS / 1000}s`
  return 'could not connect'
}

/**
 * Reads are requested for real. Writes are never sent: an OPTIONS request to a path that exists is
 * answered with 405, and to one that does not with 404, so it shows the endpoint is there and does nothing.
 */
export async function probe(base: string, name: string, backtest: string | null): Promise<Result> {
  const [method, template] = name.split(' ') as [string, string]
  const read = method === 'GET'
  if (read && template.includes('{backtest_id}') && !backtest)
    return { name, state: 'skipped', detail: 'needs a finished backtest' }
  const path = template
    .replace('{account_id}', 'paper')
    .replace('{backtest_id}', read && backtest ? backtest : 'none')
    .replace('{table}', 'equity')
    .replace(/\{\w+\}/g, 'none')
  const started = performance.now()
  try {
    const response = await request(`${base}${path}${QUERY[path] ?? ''}`, read ? 'GET' : 'OPTIONS')
    await response.arrayBuffer()
    const up = read ? response.status === 200 : response.status === 405
    const took = `${Math.round(performance.now() - started)} ms`
    return { name, state: up ? 'up' : 'down', detail: up ? took : `answered ${response.status}` }
  } catch (error) {
    return { name, state: 'down', detail: reason(error) }
  }
}

/** Null when the server cannot say. The endpoint's own probe reports why. */
async function read<T>(url: string): Promise<T | null> {
  try {
    const response = await request(url, 'GET')
    return response.ok ? ((await response.json()) as T) : null
  } catch {
    return null
  }
}

async function worker(base: string): Promise<Result> {
  const status = await read<{ worker: { ok: boolean } }>(`${base}/api/status`)
  const ok = status?.worker.ok === true
  const detail = ok ? 'running' : status ? 'not running: stops and orders will not trigger' : 'unknown'
  return { name: 'Background worker', state: ok ? 'up' : 'down', detail }
}

/** Compares the list above with what the running API says it has. */
async function catalogue(base: string): Promise<Result[]> {
  const name = 'Endpoint list'
  const api = await read<{ paths: Record<string, Record<string, unknown>> }>(`${base}/api/openapi.json`)
  if (!api) return [{ name, state: 'down', detail: 'the API did not list its endpoints' }]
  const live = Object.entries(api.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`),
  )
  const wrong: Result[] = [
    ...live
      .filter((e) => !ENDPOINTS.includes(e))
      .map((e) => ({ name: e, state: 'down' as const, detail: 'new: add it to web/monitor/check.ts' })),
    ...ENDPOINTS.filter((e) => !live.includes(e)).map((e) => ({
      name: e,
      state: 'down' as const,
      detail: 'gone from the API',
    })),
  ]
  return wrong.length > 0 ? wrong : [{ name, state: 'up', detail: `${live.length} endpoints` }]
}

export async function checkAll(base: string): Promise<Result[]> {
  const runs = await read<{ id: string; status: string }[]>(`${base}/api/backtests`)
  const backtest = runs?.find((r) => r.status === 'succeeded')?.id ?? null
  const names = [...PAGES.map((path) => `GET ${path}`), ...ENDPOINTS]
  const results: Result[] = []
  for (let i = 0; i < names.length; i += AT_ONCE)
    results.push(
      ...(await Promise.all(names.slice(i, i + AT_ONCE).map((name) => probe(base, name, backtest)))),
    )
  const listed = await catalogue(base)
  // An endpoint that is gone has already been reported by its own probe.
  const seen = new Set(results.filter((r) => r.state === 'down').map((r) => r.name))
  return [...results, ...listed.filter((r) => !seen.has(r.name)), await worker(base)]
}
