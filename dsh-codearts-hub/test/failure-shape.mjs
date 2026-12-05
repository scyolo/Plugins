// Proves the failure objects this plugin hands the harness are ones the harness can rebuild.
//
// The regression this guards: a failure carrying `status: 0` made `LlmError.fromFailure` throw
// "LlmError status must be an integer from 100 through 599", so the run banner showed that
// harness message instead of the CodeArts reason.
//
// Run with the DSH runtime (it is the Node the app ships):
//   $env:ELECTRON_RUN_AS_NODE=1; & "<install>\DeepSeek Harness.exe" test\failure-shape.mjs
// Set DSH_LLM_LIB when the installation lives elsewhere.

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

const { classifyFailure } = await import(ASSET + 'adapter.js')
const { CodeArtsError } = await import(ASSET + 'upstream.js')
const { LlmError, resolveRetryPolicy } = await import(LLM)

let failures = 0
const check = (label, condition, detail) => {
  if (condition) {
    console.log('PASS  ' + label)
    return
  }
  failures++
  console.log('FAIL  ' + label + (detail ? '  → ' + detail : ''))
}

// --- the bug itself ---------------------------------------------------------
try {
  LlmError.fromFailure({ message: 'upstream said no', code: 'UNKNOWN', status: 0 })
  check('status:0 is rejected by LlmError.fromFailure (regression documented)', false)
} catch (error) {
  check('status:0 is rejected by LlmError.fromFailure (regression documented)',
    error.message === 'LlmError status must be an integer from 100 through 599', error.message)
}

// --- the classifier --------------------------------------------------------
const httpError = (status, message = 'gateway said no') => Object.assign(new Error(message), { status, code: 'HTTP_' + status })
const netError = () => new TypeError('fetch failed', { cause: new Error('read ECONNRESET') })
const timeoutError = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })

const cases = [
  ['slot busy in-band frame', new CodeArtsError('并发会话数已达上限(3个)', { code: 'TM.00001041', slotBusy: true }), 'RATE_LIMIT', 429],
  ['pool exhaustion', new CodeArtsError('所有账号的会话槽位都被占用', { code: 'TM.00001041', slotBusy: true, status: 429 }), 'RATE_LIMIT', 429],
  ['http 500', httpError(500), 'SERVER', 500],
  ['http 503', httpError(503), 'SERVER', 503],
  ['http 429', httpError(429), 'RATE_LIMIT', 429],
  ['http 401', httpError(401, 'invalid_grant'), 'AUTH', 401],
  ['http 400 generic', httpError(400, 'bad request body'), 'INVALID_REQUEST', 400],
  ['context overflow', httpError(400, 'maximum context length is 131072 tokens'), 'CONTEXT_WINDOW_EXCEEDED', 400],
  ['transport', netError(), 'TRANSPORT', undefined],
  ['timeout', timeoutError(), 'TIMEOUT', undefined],
  ['in-band quota frame', new CodeArtsError('当前账号可用额度不足', { code: 'AG.000123' }), 'QUOTA', undefined],
  ['missing credential', new CodeArtsError('尚未登录任何华为云账号', { missingCredential: true }), 'MISSING_CREDENTIAL', undefined],
  ['abort', Object.assign(new Error('aborted'), { name: 'AbortError' }), 'ABORTED', undefined],
  ['plain unknown', new Error('something odd'), 'UNKNOWN', undefined],
]
for (const [label, error, code, status] of cases) {
  const result = classifyFailure(error)
  check(`${label} → ${code}`, result.code === code, 'got ' + result.code + ' / ' + result.message)
  if (status !== undefined) check(`${label} carries HTTP ${status}`, result.status === status, 'got ' + String(result.status))
  else check(`${label} carries no status`, result.status === undefined, 'got ' + String(result.status))
}

// --- every failure survives the harness round trip --------------------------
const samples = cases.map(([, error]) => classifyFailure(error))
samples.push(classifyFailure(new CodeArtsError('x', { code: 'CODEARTS_ERROR' })))
samples.push({ message: 'no user message to send', code: 'INVALID_REQUEST' })
samples.push({ message: 'model is not in the catalog', code: 'UNKNOWN_MODEL' })
samples.push({ message: '已取消', code: 'ABORTED' })

for (const sample of samples) {
  const hasStatus = Object.prototype.hasOwnProperty.call(sample, 'status')
  check(`status in range for ${sample.code}`, !hasStatus || (Number.isInteger(sample.status) && sample.status >= 100 && sample.status <= 599),
    'got ' + String(sample.status))
  check(`non-empty message for ${sample.code}`, typeof sample.message === 'string' && sample.message.length > 0)
  check(`non-empty code for ${sample.code}`, typeof sample.code === 'string' && sample.code.length > 0)
  let rebuilt = null
  try {
    rebuilt = LlmError.fromFailure(sample)
  } catch (error) {
    check(`harness rebuilds ${sample.code}`, false, error.message)
    continue
  }
  check(`harness rebuilds ${sample.code}`, rebuilt.message === sample.message && rebuilt.code === sample.code)
  check(`json round trip for ${sample.code}`, JSON.stringify(JSON.parse(JSON.stringify(sample))) === JSON.stringify(sample))
}

// --- the retry contract ----------------------------------------------------
const policy = resolveRetryPolicy(undefined, 'test')
for (const code of ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT']) {
  check(`host retries ${code} by default`, policy.retryableCodes.includes(code), policy.retryableCodes.join(','))
}
check('host does not retry AUTH', !policy.retryableCodes.includes('AUTH'))
check('host does not retry MISSING_CREDENTIAL', !policy.retryableCodes.includes('MISSING_CREDENTIAL'))

console.log('\n' + (failures === 0 ? 'ALL PASS' : failures + ' FAILED'))
process.exit(failures === 0 ? 0 : 1)
