// ---------------------------------------------------------------------------
// 账号派发诊断 — 为什么某个账号一直没接到请求
//
// An idle account is almost never "broken"; it is excluded, and the reason is
// spread across four different places:
//
//   * the **key whitelist** — an account missing from every key's `accounts` list
//     can never be picked for that key, no matter how healthy it is. This is the
//     one that actually bit us: 国际版 had two accounts and a key that named only
//     one, so the second had 0 requests in its entire history while looking
//     perfectly fine in the table.
//   * a **model cap** — the upstream said this (account, model) is out of quota
//     until a wall-clock reset (`modelCaps`), typically the next day.
//   * a **model cooldown** — a 429 that is not a quota verdict, parked for minutes.
//   * static switches — `enabled`, `tasksEnabled`, `breakerFor`, and the key's own
//     `realm` binding.
//
// Each of these is computed from data the panel already has, so the diagnosis can
// be exact instead of a guess: the point is to name the one blocking gate, not to
// say "no traffic".
// ---------------------------------------------------------------------------

/** Human duration for a remaining-milliseconds value, e.g. "23 小时". */
function fmtRemain(ms) {
  const total = Math.max(0, Math.round(num(ms) / 1000))
  if (total <= 0) return '已过期'
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (hours >= 24) return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  if (minutes > 0) return `${minutes} 分`
  return `${total} 秒`
}

/** Epoch seconds → 'MM-DD HH:mm', or '' when not a usable timestamp. */
function fmtEpoch(value) {
  const seconds = num(value)
  if (!seconds) return ''
  const date = new Date(seconds * 1000)
  if (Number.isNaN(date.getTime())) return ''
  const pad = n => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Which keys can reach this account.
 *
 * A key with an empty `accounts` list means "no restriction", so it reaches every
 * account of its realm. A key with a list reaches only those uids.
 */
function keysReaching(account, apiKeys) {
  const a = obj(account)
  const uid = str(a.uid)
  const realm = str(a.realm)
  return arr(apiKeys).filter(item => {
    const key = obj(item)
    if (key.enabled === false) return false
    const keyRealm = str(key.realm)
    // An empty key realm is 通用 and covers every pool.
    if (keyRealm && keyRealm !== realm) return false
    const allowed = arr(key.accounts).map(str)
    return allowed.length === 0 || allowed.includes(uid)
  })
}

/**
 * The single reason this account is not getting requests, or null when nothing
 * blocks it.
 *
 * Ordered by how hard the gate is: a static switch outranks a quota cap (there is
 * no point waiting out a cap on an account that is disabled), and the whitelist
 * outranks everything transient (waiting will not help if no key names it).
 */
function dispatchBlocker(account, context) {
  const a = obj(account)
  const ctx = obj(context)
  const now = num(ctx.now) || Date.now()

  if (a.enabled !== true) return { gate: 'disabled', text: '账号已停用' }
  if (a.accountBanned === true) return { gate: 'banned', text: '上游已封禁该账号' }
  if (a.tokenExpired === true || str(a.expiresIn) === 'expired') {
    return { gate: 'credential', text: '登录凭证已失效，需要重新登录' }
  }
  if (num(a.breakerFor) > 0) {
    return { gate: 'breaker', text: `熔断中，${fmtRemain(num(a.breakerFor) * 1000)}后恢复` }
  }

  // No key can reach it: this is the one that hides best, because the account
  // looks completely healthy everywhere else on the page.
  const keys = keysReaching(a, ctx.apiKeys)
  if (arr(ctx.apiKeys).length > 0 && keys.length === 0) {
    return {
      gate: 'whitelist',
      text: '没有任何 API Key 的账号白名单包含它，永远不会被派发',
      detail: '把该账号加进对应版本 Key 的白名单，或把该 Key 的白名单留空（不限）。',
    }
  }

  // Per-model quota / cooldown. The gateway sends `modelCooldowns` as a list of
  // `{ model, expiresAt, startedAt, cappedAt }`:
  //
  //   * `cappedAt` present → the upstream answered code 6004, i.e. this (account,
  //     model) is out of quota until `expiresAt` (usually the next day). That is a
  //     quota verdict, not a transient throttle;
  //   * no `cappedAt` → an ordinary 429 parked for minutes.
  //
  // Both live in the same list, so the presence of `cappedAt` is what separates
  // "wait a few minutes" from "wait until tomorrow".
  const cooldowns = (Array.isArray(a.modelCooldowns) ? a.modelCooldowns : []).map(entry => obj(entry))
  for (const entry of cooldowns) {
    const until = num(entry.expiresAt)
    if (until <= now) continue
    const model = str(entry.model) || '该模型'
    const isCap = num(entry.cappedAt) > 0
    return {
      gate: isCap ? 'quota' : 'cooldown',
      text: isCap
        ? `${model} 配额用尽，${fmtRemain((until - now) * 1000)}后重置（${fmtEpoch(until)}）`
        : `${model} 冷却中，${fmtRemain((until - now) * 1000)}后恢复`,
      detail: isCap
        ? '上游返回 6004（额度用尽），不是故障；到点自动恢复。同版本的其他账号可以顶上。'
        : undefined,
      model,
      until,
      capped: isCap,
    }
  }

  // A legacy shape some builds used: `modelCaps` as an object of {reset}. Kept so a
  // gateway that returns it is still diagnosed correctly.
  const caps = obj(a.modelCaps)
  for (const model of Object.keys(caps)) {
    const reset = num(obj(caps[model]).reset)
    if (reset > now) {
      return {
        gate: 'quota',
        text: `${model} 配额用尽，${fmtRemain((reset - now) * 1000)}后重置（${fmtEpoch(reset)}）`,
        detail: '这是上游的额度判定，不是故障；到点会自动恢复。同版本的其他账号可以顶上。',
        model,
        until: reset,
        capped: true,
      }
    }
  }

  if (a.dailyLimitBlocked === true) {
    return { gate: 'dailyLimit', text: '触发本地日 token 限额，0 点恢复' }
  }
  if (a.creditLimitReached === true) {
    return { gate: 'creditLimit', text: '触发本地日积分限额，仅免费模型可用' }
  }
  if (a.reserveBlocked === true) {
    return { gate: 'reserve', text: '余额触及保留积分下限，停止接单' }
  }
  if (a.inCooldown === true) {
    return { gate: 'cooldown', text: `冷却中，${fmtRemain(num(a.cooldownFor) * 1000)}后恢复` }
  }
  return null
}

/**
 * Diagnose one realm: which accounts are reachable, which are blocked and why.
 *
 * `catalogue` maps model id → whether it is free, so the hint can tell the user
 * whether another account could serve the same request.
 */
function realmDispatchReport(accounts, apiKeys, context) {
  const ctx = { ...(context || {}), apiKeys }
  const rows = arr(accounts).map(item => {
    const a = obj(item)
    const blocker = dispatchBlocker(a, ctx)
    return {
      uid: str(a.uid),
      nickname: str(a.nickname) || shortId(a.uid),
      realm: str(a.realm),
      keys: keysReaching(a, apiKeys).map(k => str(obj(k).name) || str(obj(k).id)),
      blocker,
      ready: blocker === null,
    }
  })
  return {
    rows,
    ready: rows.filter(row => row.ready),
    blocked: rows.filter(row => !row.ready),
    /** True when at least one account can serve — the realm is not wedged. */
    serviceable: rows.some(row => row.ready),
  }
}

// ---------------------------------------------------------------------------
// 派发健康 card — 放在账号页，直接回答「哪个账号没在接单、为什么」
// ---------------------------------------------------------------------------
function DispatchCard(props) {
  const p = props || {}
  const accounts = arr(p.accounts)
  const apiKeys = arr(p.apiKeys)
  const realm = str(p.realm)

  const scoped = React.useMemo(
    () => accounts.filter(item => !realm || str(obj(item).realm) === realm),
    [accounts, realm],
  )

  // `modelCaps` / `modelCooldowns` come from the gateway's own account payload when
  // present; a build that does not expose them simply yields no quota verdict.
  const report = React.useMemo(
    () => realmDispatchReport(scoped, apiKeys, { now: Date.now() }),
    [scoped, apiKeys],
  )

  if (scoped.length === 0) return null

  const blocked = report.blocked

  // Built as named pieces rather than one nested expression: this much nesting is
  // where bracket-counting mistakes come from, and they surface as a syntax error
  // in the bundled client rather than at the line that caused them.
  const statusCell = row => {
    if (!row.blocker) return h(Chip, { tone: 'ok' }, '可接单')
    return h('div', { className: 'wbx-stack' },
      h(Chip, { tone: 'warn' }, row.blocker.text),
      row.blocker.detail ? h('span', { className: 'wbx-muted' }, row.blocker.detail) : null)
  }

  const bodyRows = report.rows.map(row => h('tr', { key: row.uid },
    h('td', null, row.nickname),
    h('td', null, h(Chip, { tone: keyRealmTone(row.realm) }, keyRealmLabel(row.realm))),
    h('td', null, row.keys.length > 0
      ? row.keys.join('、')
      : h('span', { className: 'wbx-muted' }, '无（任何 Key 都派不到它）')),
    h('td', null, statusCell(row))))

  const table = h('div', { className: 'wbx-table-wrap' },
    h('table', { className: 'wbx-table' },
      h('thead', null, h('tr', null,
        h('th', null, '账号'),
        h('th', null, '版本'),
        h('th', null, '可达 Key'),
        h('th', null, '状态'))),
      h('tbody', null, bodyRows)))

  const whitelistWarning = blocked.some(row => row.blocker && row.blocker.gate === 'whitelist')
    ? h(Notice, { tone: 'warn' },
        '有账号因为不在任何 Key 的白名单里而永远接不到请求。这类账号在别处看起来完全正常，'
        + '不会报错也不会冷却——只是从来没有被选中过。')
    : null

  return h(Card, {
    title: '派发健康',
    sub: `${fmtInt(report.ready.length)} 个在接单${blocked.length > 0 ? ` · ${fmtInt(blocked.length)} 个被挡` : ''}`,
    side: h(Chip, { tone: report.serviceable ? 'ok' : 'bad' },
      report.serviceable ? '有可用账号' : '无可用账号'),
  }, table, whitelistWarning)
}