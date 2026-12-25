// ---------------------------------------------------------------------------
// 网关错误归类 — 把 429 拆成「等一等」和「坏了」
//
// A 429 from the gateway is three different things, and treating them alike is
// what makes a busy pool look like a broken service:
//
//   * `pool_busy`            — every account is already serving its concurrency
//                              limit. Nothing is wrong; retry in seconds. The
//                              gateway added this distinct `error.code` in v2.4.1
//                              precisely so clients would stop backing off like a
//                              503.
//   * `rate_limit_error`     — a real upstream window (6004 / model throttle).
//                              Retrying immediately cannot help; wait for `reset_at`.
//   * anything else          — a genuine failure.
//
// The panel shows gateway errors in several places (test results, action notices,
// log rows), so the classification is centralised here rather than repeated.
// ---------------------------------------------------------------------------

/**
 * Classify one gateway error body.
 *
 * Returns `{ kind, label, retryable, waitSeconds, text }`:
 *   kind      'pool_busy' | 'rate_limit' | 'auth' | 'not_found' | 'error'
 *   retryable whether an immediate retry (after `waitSeconds`) is reasonable
 */
function classifyGatewayError(error) {
  const e = obj(error)
  const body = obj(e.body) || {}
  const inner = obj(body.error) || obj(e.error) || {}
  const code = str(inner.code) || str(body.code) || str(e.code)
  const message = str(inner.message) || str(body.message) || str(e.message) || ''
  const status = num(e.status) || num(body.status)
  const retryAfter = num(inner.retry_after) || num(body.retry_after) || num(e.retryAfter)
  // The gateway's 429 carries the reset instant, which is the only usable answer
  // for a rate-limited model — "+60s" may still be inside the same window.
  const resetAt = num(inner.reset_at) || num(body.reset_at)
  const now = Math.floor(Date.now() / 1000)

  if (code === 'pool_busy' || /pool_busy/i.test(message)) {
    const wait = retryAfter || 5
    return {
      kind: 'pool_busy',
      label: '并发已满',
      retryable: true,
      waitSeconds: wait,
      text: `所有账号都在满负荷接单（并发上限），${wait} 秒后重试即可；这不是故障，服务本身正常。`,
    }
  }

  if (status === 429 || code === 'rate_limit_error' || /rate_limit/i.test(code)) {
    const wait = resetAt > now ? resetAt - now : (retryAfter || 60)
    return {
      kind: 'rate_limit',
      label: '上游限流',
      retryable: false,
      waitSeconds: wait,
      resetAt: resetAt > 0 ? resetAt : 0,
      text: resetAt > now
        ? `上游额度窗口用满，需等到 ${fmtEpoch(resetAt)} 才恢复（约 ${fmtRemain((resetAt - now) * 1000)}）。立刻重试无效。`
        : `上游限流，建议等待约 ${fmtRemain(wait * 1000)} 后重试。`,
    }
  }

  if (status === 401 || status === 403) {
    return {
      kind: 'auth',
      label: '鉴权失败',
      retryable: false,
      waitSeconds: 0,
      text: '面板会话已失效或权限不足；重新登录面板即可。',
    }
  }
  if (status === 404) {
    return { kind: 'not_found', label: '不存在', retryable: false, waitSeconds: 0, text: message || '目标不存在。' }
  }
  return { kind: 'error', label: '失败', retryable: false, waitSeconds: 0, text: message || '网关返回了未分类的错误。' }
}

/**
 * Split a list of gateway error rows into "wait" vs "broken".
 *
 * Used by the log view: a wall of red rows where most are `pool_busy` reads as an
 * outage, when in fact the pool was healthy and merely busy.
 */
function summarizeGatewayErrors(rows) {
  const out = { poolBusy: 0, rateLimit: 0, auth: 0, other: 0, rows: [] }
  for (const row of arr(rows)) {
    const item = obj(row)
    // Log rows use `msg`; error payloads use `message`. Read both, or the summary
    // silently counts every real log row as "other" — which is exactly what happened
    // the first time this ran against the live feed.
    const text = [item.message, item.msg, item.detail, item.error, item.text]
      .map(str).filter(Boolean).join(' ')
    // Log rows carry prose rather than a structured body, so match on the markers
    // the gateway writes.
    let kind = 'other'
    if (/pool_busy|并发已满|pool is busy|already serving/i.test(text)) kind = 'poolBusy'
    else if (/6004|rate.?limit|429|usage exceeds frequency|额度窗口/i.test(text)) kind = 'rateLimit'
    else if (/401|403|unauthor|forbidden|鉴权/i.test(text)) kind = 'auth'
    if (kind === 'poolBusy') out.poolBusy += 1
    else if (kind === 'rateLimit') out.rateLimit += 1
    else if (kind === 'auth') out.auth += 1
    else out.other += 1
    out.rows.push({ kind, row: item })
  }
  return out
}