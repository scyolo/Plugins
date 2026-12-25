// Subscription-only SSE framing adapted from the MIT-licensed client runtime.
export const CODE = {
  aborted: 'ABORTED', timeout: 'TIMEOUT', client: 'INVALID_INPUT',
  server: 'PROVIDER_ERROR', transport: 'NETWORK_ERROR',
}

export class UpstreamError extends Error {
  constructor(message, code) {
    super(message)
    this.code = code
  }
}

// Provider errors may contain echoed inputs or private credentials.
export function classifyFailure(status, payload) {
  const code = status ?? payload?.error?.code
  if (code === 401 || code === 403) return new UpstreamError('Authorization required', 'AUTH_REQUIRED')
  if (code === 429 || code === 'rate_limit_error') return new UpstreamError('Too many requests', 'RATE_LIMIT')
  return new UpstreamError('Upstream stream failed', CODE.server)
}

function classifyStreamFailure(error, signal) {
  if (error instanceof UpstreamError) return error
  return signal?.aborted ? new UpstreamError('Request aborted', CODE.aborted)
    : new UpstreamError('Upstream stream interrupted', CODE.transport)
}

export async function readSse(source, onData, signal, timeoutMs = 300000) {
  const reader = typeof source?.getReader === 'function' ? source.getReader() : null
  const iterator = reader === null ? (typeof source?.[Symbol.asyncIterator] === 'function' ? source[Symbol.asyncIterator]() : source) : null
  const decoder = new TextDecoder()
  let buffer = ''
  let data = []
  let dataBytes = 0
  let rawJson = ''
  let deadline = Date.now() + timeoutMs
  // Did this read carry anything a caller would call progress? A keepalive is a
  // comment line (`: ping`), and SSE defines it as something to ignore — so it
  // must not wind the idle clock. Before this witness existed, every read reset
  // `deadline` unconditionally, so a gateway that pings every 10–15s kept a
  // wedged, token-less turn alive indefinitely: the request never timed out, it
  // just held a connection until the gateway itself gave up (#460). The witness
  // is deliberately wider than "onData fired" — a large raw-JSON body or a
  // multi-line event can spend several reads accumulating before anything is
  // dispatched, and those reads are real progress.
  let content = false
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    try {
      const pending = reader !== null ? reader.cancel() : iterator?.cancel?.()
      void Promise.resolve(pending).catch(() => {})
      if (reader === null) void Promise.resolve(iterator?.return?.()).catch(() => {})
    } catch { /* already closed */ }
  }
  // Cancelling a reader is best effort: undici can leave an already pending
  // `next()` unresolved until the peer closes. Race that read with the caller's
  // abort so a held response cannot keep the adapter waiting.
  const next = async () => {
    if (signal?.aborted) throw new UpstreamError('request aborted', CODE.aborted)
    let onAbort, timer
    const halted = new Promise((_, reject) => {
      onAbort = () => {
        stop()
        reject(new UpstreamError('request aborted', CODE.aborted))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => {
        stop()
        reject(new UpstreamError('upstream stream idle past its deadline', CODE.timeout))
      }, Math.max(0, deadline - Date.now()))
    })
    const pending = Promise.resolve().then(() => reader !== null ? reader.read() : iterator.next())
    try {
      return await Promise.race([pending, halted])
    } finally {
      signal?.removeEventListener('abort', onAbort)
      clearTimeout(timer)
      // The losing read settles after the source is cancelled; do not let its
      // rejection become an unhandled promise after the caller has returned.
      pending.catch(() => {})
    }
  }
  const dispatch = () => {
    const payload = data.join('\n')
    data = []
    dataBytes = 0
    if (payload.trim() === '[DONE]') return true
    if (payload !== '') {
      onData(payload)
      content = true
    }
    return false
  }
  const completeData = () => {
    if (!data.length) return false
    if (data.join('\n').trim() === '[DONE]') return true
    try { JSON.parse(data.join('\n')); return true } catch { return false }
  }
  const line = value => {
    const text = value.replace(/\r$/, '').replace(/^\uFEFF/, '')
    if (rawJson || text.trimStart().startsWith('{')) {
      if (!rawJson && dispatch()) return true
      rawJson += (rawJson ? '\n' : '') + text
      if (rawJson.length > 8 * 1024 * 1024) throw new UpstreamError('upstream event exceeded its size limit', CODE.server)
      let payload
      try { payload = JSON.parse(rawJson) } catch { return false }
      rawJson = ''
      if (payload?.error || payload?.type === 'error') throw classifyFailure(undefined, payload)
      onData(JSON.stringify(payload))
      content = true
      return false
    }
    if (text === '') return dispatch()
    if (text.startsWith(':')) return false
    const colon = text.indexOf(':')
    const field = colon < 0 ? text : text.slice(0, colon)
    const valueText = colon < 0 ? '' : text.slice(colon + 1).replace(/^ /, '')
    if (field === 'data') {
      // Compatible endpoints may omit blank separators between complete JSON events.
      if (completeData() && dispatch()) return true
      if (valueText.trim() === '[DONE]') { dispatch(); return true }
      if (valueText !== '') content = true
      data.push(valueText)
      dataBytes += Buffer.byteLength(valueText, 'utf8') + 1
      if (dataBytes > 512 * 1024) throw new UpstreamError('upstream event exceeded its size limit', CODE.server)
    }
    return false
  }
  try {
    while (true) {
      const { value, done } = await next()
      if (done) break
      if (Date.now() > deadline) throw new UpstreamError('upstream stream idle past its deadline', CODE.timeout)
      if (value !== undefined) buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        const row = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (line(row)) return
        newline = buffer.indexOf('\n')
      }
      // A row still waiting for its newline counts as progress unless what has
      // arrived so far is itself a comment: `: ping` split across two reads must
      // not wind the clock, while a raw-JSON body or a half-arrived `data:` line
      // must.
      const pending = buffer.replace(/^\uFEFF/, '').replace(/\r$/, '')
      if (pending.trim() !== '' && !pending.trimStart().startsWith(':')) content = true
      if (content) {
        content = false
        deadline = Date.now() + timeoutMs
      }
    }
    // Flush the decoder so a multi-byte character split over the last two chunks
    // is not silently dropped from the final payload.
    buffer += decoder.decode()
    if (buffer && line(buffer)) return
    if (rawJson) throw new UpstreamError('upstream returned an incomplete JSON document inside its event stream', CODE.transport)
    dispatch()
  } catch (error) {
    throw classifyStreamFailure(error, signal)
  } finally {
    stop()
    if (reader !== null) {
      try { reader.releaseLock?.() } catch { /* pending read is still unwinding */ }
    }
  }
}
