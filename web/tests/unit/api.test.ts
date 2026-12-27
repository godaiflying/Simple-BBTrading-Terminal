import { ApiError, api, message } from '@/lib/api'
import { offline, refuse, server } from '../support/server'

test('sends JSON only when there is a body', async () => {
  const spy = jest.spyOn(globalThis, 'fetch')
  await api('/alerts')
  expect(spy).toHaveBeenLastCalledWith('/api/alerts', {
    method: 'GET',
    headers: undefined,
    body: undefined,
    cache: 'no-store',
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
