import { QueryClient } from '@tanstack/react-query'

const RETRY_MS = 3000

/** The app's rules for asking the server. The tests use the same ones, without the first quick retry. */
export function newClient(retry = 1) {
  // The server is on this computer, so the browser's idea of being offline means nothing. Left to
  // itself the library would stop prices, and hold a clicked order and send it when the network returns.
  const networkMode = 'always'
  return new QueryClient({
    defaultOptions: {
      queries: {
        networkMode,
        retry,
        refetchOnWindowFocus: true,
        // Anything not already on a timer keeps trying after a failure until it has an answer.
        refetchInterval: (query) => (query.state.status === 'error' ? RETRY_MS : false),
      },
      mutations: { networkMode },
    },
  })
}
