import * as data from './fixtures'

export interface Call {
  method: string
  path: string
  query: URLSearchParams
  body: any
}
class Failure {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {}
}
/** The server answers and says no. */
export const refuse = (status: number, detail: unknown) => new Failure(status, { detail })
/** The server never answers. */
export const offline = () => {
  throw new TypeError('Failed to fetch')
}
/** The server is still thinking. */
export const pending = () => new Promise<never>(() => {})

type Reply = unknown | ((call: Call) => unknown)

const DEFAULTS: Record<string, Reply> = {
  'GET /instruments': ({ query }: Call) => {
    const q = (query.get('q') ?? '').toLowerCase()
    return data.instruments.filter((i) => `${i.id} ${i.name}`.toLowerCase().includes(q))
  },
  'GET /quotes': ({ query }: Call) =>
    (query.get('ids') ?? '').split(',').map((id) => ({ ...data.quote, instrument_id: id })),
  'GET /bars': ({ query }: Call) => ({ bars: data.bars.slice(-Number(query.get('limit'))) }),
  'GET /layout': () => data.layout,
  'PUT /layout': ({ body }: Call) => body,
  'GET /status': () => data.status,
  'GET /accounts/paper': () => data.account,
  'GET /accounts/paper/orders': () => [],
  'GET /accounts/paper/fills': () => [],
  'GET /accounts/paper/risk-limits': () => data.limits,
  'POST /accounts/paper/orders/preview': () => data.preview,
  'GET /watchlists': () => data.watchlists,
  'GET /alerts': () => [],
  'GET /drafts': () => [],
  'GET /connections': () => data.connections,
  'GET /strategies': () => data.strategies,
  'GET /backtests': () => [],
}

/** An in-memory API. A request nobody planned for fails the test. */
class FakeServer {
  calls: Call[] = []
  unexpected: string[] = []
  private routes: Record<string, Reply> = {}

  reset() {
    this.calls = []
    this.unexpected = []
    this.routes = { ...DEFAULTS }
  }

  on(route: string, reply: Reply) {
    this.routes[route] = reply
  }

  /** Bodies sent to one route, oldest first. */
  sent(route: string): any[] {
    return this.calls.filter((c) => `${c.method} ${c.path}` === route).map((c) => c.body)
  }

  fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    const call: Call = {
      method: init.method ?? 'GET',
      path: pathname.replace(/^\/api/, ''),
      query: searchParams,
      body: init.body === undefined ? undefined : JSON.parse(init.body),
    }
    this.calls.push(call)
    const route = `${call.method} ${call.path}`
    if (!(route in this.routes)) {
      this.unexpected.push(route)
      return respond(404, { detail: 'No such route in this test' })
    }
    const reply = this.routes[route]
    const answer = await (typeof reply === 'function' ? reply(call) : reply)
    if (answer instanceof Failure) return respond(answer.status, answer.body)
    return answer === undefined ? respond(204, null) : respond(200, answer)
  }
}

const respond = (status: number, body: unknown) => ({
  status,
  ok: status < 400,
  json: async () => structuredCloneJson(body),
})
const structuredCloneJson = (body: unknown) => JSON.parse(JSON.stringify(body))

export const server = new FakeServer()
