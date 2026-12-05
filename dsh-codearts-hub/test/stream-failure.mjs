// Drives the real adapter stream() against a pool that fails, and checks the terminal chunk the
// harness receives. This is the path that produced the "LlmError status must be an integer"
// banner: the failure object must survive `LlmError.fromFailure` and keep the upstream reason.

import fs from 'node:fs'

const ASSET = new URL('../lib/', import.meta.url).href
// The harness's `dsh-llm` is not a dependency of this plugin: it ships with the DSH installation.
// The default resolves it from the profile's `node_modules` (where a profile install puts it);
// set DSH_LLM_LIB to point somewhere else, e.g. `file:///…/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js`.
const LLM = (() => {
  if (process.env.DSH_LLM_LIB) return process.env.DSH_LLM_LIB
  const candidates = [
    new URL('../../../node_modules/@deepseek-ai/dsh-llm/lib/index.js', import.meta.url),
    new URL('../../../node_modules/@deepseek-ai/dsh-llm/lib/index.mjs', import.meta.url),
  ]
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate.href
  return candidates[0].href
})()

const { CodeArtsAdapter } = await import(ASSET + 'adapter.js')
const { CodeArtsError } = await import(ASSET + 'upstream.js')
const { LlmError } = await import(LLM)

let failures = 0
const check = (label, condition, detail) => {
  if (condition) { console.log('PASS  ' + label); return }
  failures++
  console.log('FAIL  ' + label + (detail ? '  → ' + detail : ''))
}

const makeAdapter = (runChat, extra = {}) => {
  const recorded = []
  const pool = {
    model: modelId => (modelId === 'ghost' ? null : { id: modelId, name: 'X', maxTokens: 65536, contextWindow: 131072 }),
    models: () => [],
    runChat,
    noteFailure: entry => recorded.push(entry),
    ...extra,
  }
  return { adapter: new CodeArtsAdapter({ pool, ctx: {}, log: () => {} }), recorded }
}

const messages = [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]

// --- transport failure mid-run ---------------------------------------------
{
  const { adapter, recorded } = makeAdapter(async function* () {
    throw new TypeError('fetch failed', { cause: new Error('read ECONNRESET') })
  })
  const chunks = []
  for await (const chunk of adapter.stream({ model: 'deepseek-v4.1-flash-1017', messages })) chunks.push(chunk)
  const finish = chunks[chunks.length - 1]
  check('stream ends with exactly one finish chunk', finish.type === 'finish')
  check('finish is an error finish', finish.reason.kind === 'error', JSON.stringify(finish.reason))
  check('transport failure is TRANSPORT', finish.reason.failure.code === 'TRANSPORT', finish.reason.failure.code)
  check('failure carries no status', finish.reason.failure.status === undefined, String(finish.reason.failure.status))
  check('failure keeps the cause text', finish.reason.failure.message.includes('ECONNRESET'), finish.reason.failure.message)
  check('the reason was recorded for diagnostics', recorded.length === 1 && recorded[0].code === 'TRANSPORT')
  check('chunks round trip through JSON', JSON.stringify(JSON.parse(JSON.stringify(chunks))) === JSON.stringify(chunks))
  let rebuilt = null
  try { rebuilt = LlmError.fromFailure(finish.reason.failure) } catch (error) { check('harness rebuilds the failure', false, error.message) }
  if (rebuilt) check('harness rebuilds the failure', rebuilt.code === 'TRANSPORT' && rebuilt.message === finish.reason.failure.message)
}

// --- in-band gateway error after some output -------------------------------
{
  const { adapter } = makeAdapter(async function* () {
    yield { kind: 'text', text: '部分输出' }
    throw new CodeArtsError('当前账号可用额度不足', { code: 'AG.000123' })
  })
  const chunks = []
  for await (const chunk of adapter.stream({ model: 'deepseek-v4.1-flash-1017', messages })) chunks.push(chunk)
  const finish = chunks[chunks.length - 1]
  check('partial text is closed before the failure', chunks.some(chunk => chunk.type === 'block-end'))
  check('quota failure is QUOTA', finish.reason.failure.code === 'QUOTA', finish.reason.failure.code)
  check('business code stays visible in the message', finish.reason.failure.message.includes('AG.000123'), finish.reason.failure.message)
  check('chunks round trip through JSON', JSON.stringify(JSON.parse(JSON.stringify(chunks))) === JSON.stringify(chunks))
}

// --- unknown model ---------------------------------------------------------
{
  const { adapter } = makeAdapter(async function* () { yield { kind: 'text', text: 'never' } })
  const chunks = []
  for await (const chunk of adapter.stream({ model: 'ghost', messages })) chunks.push(chunk)
  const finish = chunks[chunks.length - 1]
  check('unknown model reports UNKNOWN_MODEL', finish.reason.failure.code === 'UNKNOWN_MODEL')
  check('unknown model carries no status', finish.reason.failure.status === undefined)
  let rebuilt = null
  try { rebuilt = LlmError.fromFailure(finish.reason.failure) } catch (error) { check('harness rebuilds UNKNOWN_MODEL', false, error.message) }
  if (rebuilt) check('harness rebuilds UNKNOWN_MODEL', true)
}

// --- pool exhaustion -------------------------------------------------------
{
  const { adapter } = makeAdapter(async function* () {
    throw new CodeArtsError('所有账号的会话槽位都被占用', { code: 'TM.00001041', slotBusy: true, status: 429 })
  })
  const chunks = []
  for await (const chunk of adapter.stream({ model: 'deepseek-v4.1-flash-1017', messages })) chunks.push(chunk)
  const finish = chunks[chunks.length - 1]
  check('exhaustion reports RATE_LIMIT', finish.reason.failure.code === 'RATE_LIMIT', finish.reason.failure.code)
  check('exhaustion keeps HTTP 429 so the host retries', finish.reason.failure.status === 429)
  let rebuilt = null
  try { rebuilt = LlmError.fromFailure(finish.reason.failure) } catch (error) { check('harness rebuilds RATE_LIMIT', false, error.message) }
  if (rebuilt) check('harness rebuilds RATE_LIMIT', rebuilt.failure?.status === 429, JSON.stringify(rebuilt.failure))
}

// --- user stop -------------------------------------------------------------
{
  const controller = new AbortController()
  const { adapter } = makeAdapter(async function* () {
    throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
  })
  const chunks = []
  controller.abort()
  for await (const chunk of adapter.stream({ model: 'deepseek-v4.1-flash-1017', messages, signal: controller.signal })) chunks.push(chunk)
  const finish = chunks[chunks.length - 1]
  check('a stop ends as aborted, not as a failure', finish.reason.kind === 'aborted', finish.reason.kind)
  check('aborted failure carries no status', finish.reason.failure.status === undefined)
}

console.log('\n' + (failures === 0 ? 'ALL PASS' : failures + ' FAILED'))
process.exit(failures === 0 ? 0 : 1)
