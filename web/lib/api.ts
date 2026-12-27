/** The server answered and said no. The message is written for the user. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** Longer than the server spends on an outside source, so its own explanation arrives first. */
const READ_MS = 10_000
/** Generous, because giving up on a write leaves its outcome unknown. */
const WRITE_MS = 30_000

/** Rejects with something other than `ApiError` when no whole answer came. A write may still have happened. */
export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  abandoned?: AbortSignal,
): Promise<T> {
  const late = AbortSignal.timeout(method === 'GET' ? READ_MS : WRITE_MS)
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    signal: abandoned ? AbortSignal.any([abandoned, late]) : late,
  })
  if (response.status === 204) return undefined as T
  if (!response.ok)
    throw new ApiError(response.status, describe(response.status, await response.json().catch(() => null)))
  return response.json()
}

function describe(status: number, data: unknown): string {
  const detail = (data as { detail?: unknown } | null)?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail[0]?.msg) {
    const field = String(detail[0].loc?.at(-1) ?? '').replaceAll('_', ' ')
    return `${field ? `${field}: ` : ''}${detail[0].msg}`
  }
  return `The terminal's server had a problem (${status}). Try again.`
}

export function message(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return 'Could not reach the terminal’s server. Check that it is still running.'
}
