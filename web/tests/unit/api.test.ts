import { ApiError, api, message } from '@/lib/api'
import { offline, pending, refuse, server } from '../support/server'

test('sends JSON only when there is a body', async () => {
  const spy = jest.spyOn(globalThis, 'fetch')
  await api('/alerts')
  expect(spy).toHaveBeenLastCalledWith('/api/alerts', {
    method: 'GET',
    headers: undefined,
    body: undefined,
    cache: 'no-store',
    signal: expect.any(AbortSignal),
  })
  server.on('POST /alerts', ({ body }: any) => body)
  expect(await api('/alerts', 'POST', { level: '1' })).toEqual({ level: '1' })
  expect(spy.mock.lastCall?.[1]?.headers).toEqual({ 'Content-Type': 'application/json' })
})

test('an empty answer is undefined', async () => {
  server.on('DELETE /alerts/1', undefined)
  expect(await api('/alerts/1', 'DELETE')).toBeUndefined()
})

test.each([
  ['a message', 'Too big', 'Too big'],
  [
    'a field error',
    [{ loc: ['body', 'max_daily_loss'], msg: 'must be positive' }],
    'max daily loss: must be positive',
  ],
  ['an error with no field', [{ msg: 'is wrong' }], 'is wrong'],
  ['anything else', { odd: true }, "The terminal's server had a problem (422). Try again."],
])('explains %s', async (_, detail, text) => {
  server.on('GET /alerts', refuse(422, detail))
  const error = await api<ApiError>('/alerts').catch((e) => e as ApiError)
  expect(error).toBeInstanceOf(ApiError)
  expect([error.status, message(error)]).toEqual([422, text])
})

test('an answer that is not JSON still gives a readable error', async () => {
  globalThis.fetch = (async () => ({
    status: 502,
    ok: false,
    json: () => Promise.reject(new Error('html')),
  })) as any
  await expect(api('/alerts')).rejects.toThrow('had a problem (502)')
})

test('no answer at all is explained differently', async () => {
  server.on('GET /alerts', offline)
  expect(message(await api('/alerts').catch((e) => e))).toMatch(/Could not reach/)
})

describe('giving up', () => {
  beforeEach(() => void jest.useFakeTimers())
  afterEach(() => void jest.useRealTimers())

  test.each([
    ['GET', 10_000],
    ['POST', 30_000],
  ])('a %s with no answer stops after %i ms, and is not a refusal', async (method, limit) => {
    server.on(`${method} /alerts`, pending)
    const failed = jest.fn()
    api('/alerts', method).catch(failed)
    await jest.advanceTimersByTimeAsync(limit - 1)
    expect(failed).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    expect(failed.mock.lastCall[0]).toMatchObject({ name: 'TimeoutError' })
    expect(failed.mock.lastCall[0]).not.toBeInstanceOf(ApiError)
  })

  test('the caller can stop a request sooner', async () => {
    server.on('GET /alerts', pending)
    const caller = new AbortController()
    const answer = api('/alerts', 'GET', undefined, caller.signal)
    caller.abort()
    await expect(answer).rejects.toMatchObject({ name: 'AbortError' })
  })

  test('an answer cut off part way is a failure, not an empty answer', async () => {
    const json = () => Promise.reject(new DOMException('Too slow', 'TimeoutError'))
    globalThis.fetch = (async () => ({ status: 200, ok: true, json })) as any
    await expect(api('/orders', 'POST', {})).rejects.toMatchObject({ name: 'TimeoutError' })
  })
})
