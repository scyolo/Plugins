import { createChannel } from './channel.js'
import { CODE, UpstreamError } from './http.js'

/**
 * Deliver callback chunks as they arrive. Abort and iterator return cancel the
 * producer; observing its promise must not block a caller if a provider hangs.
 */
export async function* subscriptionChunks(runtime, request) {
  if (typeof runtime?.complete !== 'function') {
    throw new UpstreamError('Subscription runtime is unavailable', CODE.client)
  }
  const controller = new AbortController()
  const channel = createChannel()
  const abortError = () => new UpstreamError('Subscription completion aborted', CODE.aborted)
  const abort = () => {
    controller.abort()
    channel.push(abortError())
  }
  if (request.signal?.aborted) throw abortError()
  request.signal?.addEventListener('abort', abort, { once: true })
  let active = true
  let queued = 0
  const pending = Promise.resolve().then(() => {
    if (controller.signal.aborted) throw abortError()
    return runtime.complete({ ...request, signal: controller.signal }, chunk => {
      if (!active || controller.signal.aborted) return
      if (++queued > 4096) {
        channel.push(new UpstreamError('Subscription stream buffer exceeded', CODE.server))
        controller.abort()
        return
      }
      channel.push(chunk)
    })
  }).then(() => {
    channel.push(undefined)
  }, error => {
    channel.push(error instanceof Error ? error : new UpstreamError('Subscription completion failed', CODE.server))
  })
  try {
    for await (const chunk of channel.read()) {
      queued--
      if (controller.signal.aborted) throw abortError()
      yield chunk
    }
  } finally {
    active = false
    request.signal?.removeEventListener('abort', abort)
    controller.abort()
    void pending.catch(() => {})
  }
}
