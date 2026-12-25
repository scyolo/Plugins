// How long the Host waits for one gateway call.
//
// Several panel actions make the gateway do real upstream work before it
// answers: a full credit refresh walks every account serially with a 0.8–1.2 s
// "human-paced" gap between accounts. Measured on 2026-12-18 with six accounts
// it took 22.2 s — past the single 20 s timeout the Host used for every route,
// so the panel reported "网关 20000 ms 未响应" while the gateway was still
// working and then completed the sweep successfully. The daily-activity and
// task actions are slower still.
//
// Reads stay short so an unreachable gateway is still noticed quickly. Actions
// that can legitimately run for a while get a longer budget, and the catalogue
// pull gets its own because `/v1/models` may synchronously walk the upstream
// catalogue (two 10 s attempts) before it can answer.

/** Polled reads: fail fast, so an unreachable gateway shows up in the header. */
export const READ_TIMEOUT_MS = 20_000

/** Writes/actions that walk the account pool serially (credit sweep, tasks, check-ins). */
export const ACTION_TIMEOUT_MS = 180_000

/**
 * `/v1/models` may pull the upstream catalogue synchronously before answering:
 * two 10 s attempts for the remote catalogue, then — when that is empty — a
 * 30 s endpoint fetch. 90 s covers that worst case with room to spare.
 */
export const CATALOG_TIMEOUT_MS = 90_000

/** Timeout for one gateway call, chosen from its method and route. */
export function gatewayTimeout(method, pathname) {
  const route = String(pathname || '').split('?')[0]
  if (route === '/v1/models' || route === '/v1/media/models' || route === '/catalog/refresh') {
    return CATALOG_TIMEOUT_MS
  }
  if (String(method || 'GET').toUpperCase() === 'GET') return READ_TIMEOUT_MS
  return ACTION_TIMEOUT_MS
}
