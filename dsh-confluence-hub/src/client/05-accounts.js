// ---------------------------------------------------------------------------
// 账号
//
// Layout follows the gateway's own account page: a realm switch on top, a filter
// strip, two rows of actions, one grouped table (账号列表 / 当前禁用), and the
// check-in & activity log beneath.
//
// Bulk actions share one scope rule, matching the gateway's own: the ticked
// accounts when anything is ticked, otherwise the whole current filter result —
// so a button never quietly means "this page" or "the entire pool".
// ---------------------------------------------------------------------------

// The table below switches between the two views the reference page groups; 签到与活跃记录
// is a stacked section rather than a tab, so it is not listed here. 模型倍率 is a view
// over the two exits' catalogues, not a list of accounts, but it belongs beside the
// account controls the user reads it with.
const ACCOUNT_TABS = [
  { id: 'list', label: '账号列表' },
  { id: 'disabled', label: '当前禁用' },
  { id: 'models', label: '模型倍率' },
]

/** Shorten a uuid to the 8-character form the gateway's panel shows. */
function shortId(value) {
  const text = str(value)
  return text ? text.slice(0, 8) : ''
}

/**
 * Whether a realm runs the Buddy 加油站 sign-in program.
 *
 * This mirrors the gateway's own `has_checkin` realm constant (`wb_accounts`
 * REALMS): 国内版 True, 国际版 False. 加油站 is a CN-only program — the intl exit
 * has no such endpoint, so an intl account can never check in no matter what the
 * panel shows. The gateway exposes no route carrying `has_checkin`, so the panel
 * keeps its own copy; if a future build adds check-in to another exit, this moves
 * with it.
 */
function realmHasCheckin(realm) {
  return str(realm) === 'cn'
}

/**
 * The timestamp proving this account's 成长计划 counted for the day, or ''.
 *
 * The two exits advance the same growth system through different mechanisms, and
 * reading only one of them made half the table look like it had no record:
 *
 *   国内版  `lastActivityReport` — the daily 对话活跃上报 that lights up 连登
 *   国际版  `lastDailyChat`      — the daily 活跃对话 on the web channel
 *
 * `lastDailyChat` is intl-only by construction (`can_daily_chat()` returns False
 * for every other realm), so a CN account can never carry it — which is exactly
 * why every CN row read 「无本地记录」 while the evidence sat in the other field.
 */
function growthEvidence(account) {
  const a = obj(account)
  return str(a.realm) === 'cn'
    ? (str(a.lastActivityReport) || str(a.lastDailyChat))
    : (str(a.lastDailyChat) || str(a.lastActivityReport))
}

/** 'MM-DD' from a gateway timestamp, or '' when it is not a readable date. */
function shortDay(value) {
  const text = str(value)
  if (!text) return ''
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? `${match[2]}-${match[3]}` : ''
}

function accountRealmLabel(realm) {
  const value = str(realm)
  if (value === 'intl') return '国际版'
  if (value === 'cn') return '国内版'
  // The gateway gained a third exit (CodeArts, in-process Huawei Cloud) in
  // v2.3.0; an account from it reports realm 'codearts' and must not read as
  // "未知" in a table that already shows the other two in Chinese.
  if (value === 'codearts') return 'CodeArts'
  return value || '未知'
}

function accountPoolLabel(pool) {
  const value = str(pool)
  if (value === 'media') return '媒体号池'
  if (value === 'text') return '文本号池'
  return '全部号池'
}

function accountActivityLabel(account) {
  // One implementation, shared with 总览: the badge must never disagree with the
  // gateway's own page about whether an account is usable.
  const state = accountState(account)
  return { tone: state.tone, text: state.label, title: state.title }
}

/** Routes whose reply is a per-account benefit receipt, not a generic message. */
function isBenefitRoute(path) {
  return str(path) === '/accounts/checkin' || str(path) === '/accounts/daily-chat'
}

/**
 * The accounts a write route can move the balance of, when its reply has no
 * per-account `results` to read the target set from.
 *
 * Only the credit-bearing routes are named here. A route such as `/accounts/set`
 * or `/accounts/test` cannot change a balance, so it must not trigger a refresh —
 * on a large pool a refresh is one paced upstream call per account.
 */
function settleTargets(path, body, receipts) {
  const target = str(path)
  if (!isBenefitRoute(target) && target !== '/tasks/claim') return []
  // Already have the exact set from the reply: `touchedUids` reads it first.
  if (arr(receipts).length > 0) return []
  const b = obj(body)
  const explicit = str(b.uid)
  if (explicit && explicit !== 'all') return [explicit]
  return arr(b.uids).map(str).filter(Boolean)
}

/**
 * The tail of a disabled reason, keyed by the shared state label.
 *
 * Derived from `accountState()` so this list can never contradict the badge in
 * the table beside it.
 */
const DISABLED_REASONS = {
  账号封禁: '需官方申诉',
  已停用: '需手动启用',
  '已停用 · 任务中': '不接流量但仍做任务',
  凭证失效: '需重新登录',
  不可续期: 'refresh token 已被吊销 · 需重新扫码登录',
  保留积分: '保留额度未达门槛',
  日限额: '次日 0 点恢复',
  积分限额: '仅免费模型可用',
}

/** Why an account is currently not serving, for the 当前禁用 group. */
function disabledReason(account) {
  const a = obj(account)
  const state = accountState(a)
  const tail = DISABLED_REASONS[state.label]
  if (tail) return `${state.label} · ${tail}`
  return `${state.label}${state.title ? ` · ${state.title}` : ''}`
}

function AccountTableRow(props) {
  const p = props || {}
  const a = obj(p.account)
  const selected = p.selected === true
  const credits = obj(a.credits)
  const tier = obj(a.tier)
  const activity = accountActivityLabel(a)
  // Exact remaining time when the gateway reports `expiringSeconds`; the rounded
  // `days_left` is only the fallback for an older build.
  const expiringLeft = expiringHours(a)
  const expiringWin = expiringWindowDays(a)
  const [confirming, setConfirming] = React.useState('')
  const busyKey = p.busy || ''

  function ask(kind, run) {
    if (confirming !== kind) {
      setConfirming(kind)
      return
    }
    setConfirming('')
    run()
  }

  const remain = credits.remain
  const size = credits.size
  const hasCredits = remain !== undefined && remain !== null
  const errorLine = accountErrorLine(a)

  return h('tr', { className: 'wbx-acct-tr', 'data-off': a.enabled === true ? 'false' : 'true' },
    h('td', { className: 'wbx-td-check' },
      h('input', {
        type: 'checkbox',
        checked: selected,
        'aria-label': `选择 ${str(a.nickname) || str(a.uid)}`,
        onChange: () => p.onToggle(str(a.uid)),
      })),
    h('td', { className: 'wbx-td-ver' },
      h('div', { className: 'wbx-acct-tags' },
        h('span', { className: 'wbx-tag', 'data-realm': str(a.realm) }, accountRealmLabel(a.realm)),
        h('span', { className: 'wbx-tag' }, str(tier.package) || '未知档位')),
      str(a.expiresIn)
        ? h('p', { className: 'wbx-acct-exp' }, `到期: ${str(a.expiresIn)}`)
        : null),
    h('td', { className: 'wbx-td-account' },
      h('div', { className: 'wbx-acct-body' },
        h('div', { className: 'wbx-acct-name-row' },
          h('span', { className: 'wbx-chip-soft' }, accountPoolLabel(a.poolScope)),
          h('span', { className: 'wbx-acct-name' }, str(a.nickname) || shortId(a.uid) || '未命名')),
        h('div', { className: 'wbx-acct-links' },
          p.onTasksToggle
            ? h('button', {
                type: 'button',
                className: 'wbx-link-btn',
                title: a.tasksEnabled === true ? '停用任务参与' : '启用任务参与',
                onClick: () => p.onTasksToggle(a),
              }, `任务${a.tasksEnabled === true ? '开' : '关'}`)
            : null,
          h('button', {
            type: 'button',
            className: 'wbx-link-btn',
            title: '编辑备注',
            onClick: () => p.onEdit(a, 'note'),
          }, `+ 备注`),
          h('button', {
            type: 'button',
            className: 'wbx-link-btn',
            title: '编辑分组',
            onClick: () => p.onEdit(a, 'group'),
          }, `+ 分组`),
          // 保留积分覆盖 only exists on gateway 2.4.2+; an older build rejects the
          // field with "nothing to update", so the link is hidden rather than shown
          // broken.
          p.supportsReserveOverride !== false
            ? h('button', {
                type: 'button',
                className: 'wbx-link-btn',
                title: '编辑保留积分覆盖（留空继承全局）',
                onClick: () => p.onEdit(a, 'reserve'),
              }, `保留 ${num(a.reserveCreditsOverride) >= 0 && str(a.reserveCreditsOverride) !== '' ? fmtInt(a.reserveCreditsOverride) : '继承'}`)
            : null,
          str(a.note) ? h('span', { className: 'wbx-acct-note', title: str(a.note) }, str(a.note)) : null,
          str(a.group) ? h('span', { className: 'wbx-acct-note', title: str(a.group) }, str(a.group)) : null,
        ),
        h('p', { className: 'wbx-acct-meta' },
          `oauth: ${shortId(a.uid)} · 设备码: ${shortId(a.machineId)}`),
        arr(a.disabledModels).length > 0
          ? h('p', { className: 'wbx-acct-meta' }, `+ 禁用模型 ${fmtInt(arr(a.disabledModels).length)} 个`)
          : null,
        errorLine
          ? h('p', { className: 'wbx-acct-err', title: errorLine.detail }, errorLine.text)
          : null,
      )),
    h('td', { className: 'wbx-td-state' },
      h('span', { className: 'wbx-activity', 'data-tone': activity.tone, title: activity.title || undefined },
        activity.text)),
    h('td', { className: 'wbx-td-chips' },
      h('div', { className: 'wbx-act-chips' },
        // 加油站 is a CN-only program. On the intl exit there is nothing to claim,
        // so saying 「未签」 would be telling the user to do something impossible —
        // state the absence instead.
        realmHasCheckin(a.realm)
          ? (str(a.lastCheckin)
              ? h('span', {
                  className: 'wbx-mini-chip',
                  'data-tone': 'ok',
                  title: `上次 Buddy 加油站签到：${str(a.lastCheckin)}`,
                }, `Buddy 加油站·已领 ${shortDay(a.lastCheckin)}`.trim())
              : h('span', {
                  className: 'wbx-mini-chip',
                  title: '该账号今天还没签到；点上方「Buddy 加油站签到」批量领取',
                }, 'Buddy 加油站·未签'))
          : h('span', {
              className: 'wbx-mini-chip',
              'data-tone': 'idle',
              title: 'Buddy 加油站是国内版专属项目，国际版没有这个签到入口（网关 has_checkin=False）。'
                + '国际版的每日活跃由「成长计划」承担。',
            }, '加油站·国内版专属'),
        (() => {
          const evidence = growthEvidence(a)
          // 成长计划 advances through a different field per exit; show which one and
          // when, so 「有记录」 is checkable instead of a bare claim.
          return evidence
            ? h('span', {
                className: 'wbx-mini-chip',
                'data-tone': 'ok',
                title: `${str(a.realm) === 'cn' ? '对话活跃上报' : '每日活跃对话'}：${evidence}`,
              }, `成长计划·有记录 ${shortDay(evidence)}`.trim())
            : h('span', {
                className: 'wbx-mini-chip',
                title: str(a.realm) === 'cn'
                  ? '还没有对话活跃上报记录（lastActivityReport 为空）。跑一次「成长活跃上报」即可。'
                  : '还没有每日活跃对话记录（lastDailyChat 为空）。跑一次「每日活跃」即可。',
              }, '成长计划·无记录')
        })())),
    h('td', { className: 'wbx-td-proxy' },
      h('select', {
        className: 'wbx-select wbx-select--mini',
        value: str(a.proxySlot) || '',
        title: '分配代理出口',
        onChange: event => p.onSetProxy(a, event.target.value),
      },
        h('option', { value: '' }, '直连'),
        arr(p.proxySlots).map(slot => {
          const item = obj(slot)
          const id = str(item.id)
          return h('option', { key: id, value: id }, str(item.label) || id)
        }))),
    h('td', { className: 'wbx-td-weight' },
      h('input', {
        className: 'wbx-input wbx-input--mini wbx-weight',
        type: 'number',
        min: '1',
        max: '100',
        value: str(num(a.weight) || 1),
        title: '调度权重 1-100',
        onChange: event => p.onWeight(a, event.target.value),
      })),
    h('td', { className: 'wbx-td-credit' },
      h('div', { className: 'wbx-credit-cell' },
        hasCredits
          ? h('span', { className: 'wbx-credit-num' },
              h('b', null, fmtCredits(remain)),
              h('span', { className: 'wbx-credit-size' }, ` / ${fmtCredits(size)}`))
          : h('span', { className: 'wbx-muted' }, '—'),
        h('div', { className: 'wbx-credit-sub' },
          expiringLeft > 0 && expiringLeft <= expiringWin * 24
            ? h('span', {
                className: 'wbx-mini-chip',
                'data-tone': 'warn',
                title: `最早一笔积分包约 ${fmtDuration(expiringLeft * 3600)} 后到期；网关按临期优先派单`,
              }, expiringLeft < 48 ? `${fmtDuration(expiringLeft * 3600)}内到期` : `${Math.round(expiringLeft / 24)}天内到期`)
            : null,
          h('button', {
            type: 'button',
            className: 'wbx-link-btn',
            title: '查看积分明细',
            onClick: () => p.onCredits(a),
          }, '明细')))),
    h('td', { className: 'wbx-num wbx-td-num' }, fmtInt(p.requestCount)),
    h('td', { className: 'wbx-num wbx-td-num' }, fmtCompact(p.tokenCount)),
    h('td', { className: 'wbx-num wbx-td-num' }, fmtCompact(p.cachedCount)),
    h('td', { className: 'wbx-td-ops' },
      h('div', { className: 'wbx-acct-ops' },
        h(Btn, { mini: true, busy: busyKey === `${a.uid}:toggle`, onClick: () => p.onAction('toggle', a) },
          a.enabled === true ? '停用' : '启用'),
        h(Btn, { mini: true, busy: busyKey === `${a.uid}:test`, onClick: () => p.onAction('test', a) }, '测试'),
        h(Btn, { mini: true, busy: busyKey === `${a.uid}:refresh`, onClick: () => p.onAction('refresh', a) }, '刷新凭证'),
        h(Btn, { mini: true, busy: busyKey === `${a.uid}:sync`, onClick: () => p.onAction('sync', a) }, '同步昵称'),
        h(Btn, { mini: true, busy: busyKey === `${a.uid}:export`, onClick: () => p.onAction('export', a) }, '导出')),
      h('div', { className: 'wbx-acct-ops wbx-acct-ops--row2' },
        h('span', { className: 'wbx-muted' }, '出站身份:'),
        h('span', { className: 'wbx-identity', 'data-on': 'true' }, 'WB'),
        h('span', { className: 'wbx-identity' }, 'VSC'),
        h('span', { className: 'wbx-identity' }, 'CLI'),
        h(Btn, {
          mini: true,
          variant: confirming === 'delete' ? 'danger' : 'quiet',
          busy: busyKey === `${a.uid}:delete`,
          title: confirming === 'delete' ? '再点一次确认删除' : '删除账号',
          onClick: () => ask('delete', () => p.onAction('delete', a)),
        }, confirming === 'delete' ? '确认删除？' : '删除'))),
  )
}

/** The 签到与活跃记录 list. */
function ActivityPanel(props) {
  const p = props || {}
  const [range, setRange] = React.useState('7d')
  const [task, setTask] = React.useState('')
  const [result, setResult] = React.useState('')
  const [uid, setUid] = React.useState('')
  /** The activity log opens at 10 rows; more are one click away. */
  const [limit, setLimit] = React.useState(10)
  /**
   * Which tasks this realm actually runs.
   *
   * The log is global, so an intl view legitimately contains no `checkin` rows —
   * and without saying why, that reads as "my 加油站 rewards are missing". Naming
   * the realm's own tasks turns an empty filter result into an answer.
   */
  const realmNote = str(p.realm) === 'cn'
    ? '国内版任务：Buddy 加油站签到（每日积分）+ 成长活跃上报（点亮成长连登）。'
    : '国际版任务：每日活跃对话（成长连登来源）。Buddy 加油站是国内版专属，国际版没有这个签到入口。'

  const history = useLoader(async () => {
    const query = { range, limit }
    if (task) query.task = task
    if (result) query.result = result
    if (uid) query.uid = uid
    return (await gwData('/activity/history', { query })).payload
  }, [range, task, result, uid, limit], 0)

  const rows = arr(history.data && history.data.rows)
  const total = num(history.data && history.data.total)

  const taskOptions = React.useMemo(() => {
    const set = new Set()
    for (const row of rows) if (str(obj(row).task)) set.add(str(obj(row).task))
    return [...set].sort()
  }, [rows])

  return h(Card, {
    title: '签到与活跃记录',
    sub: `共 ${fmtInt(total)} 条 · ${realmNote}`,
    side: h('div', { className: 'wbx-row' },
      h('select', { className: 'wbx-select', value: range, onChange: event => setRange(event.target.value) },
        h('option', { value: '1d' }, '近 1 天'),
        h('option', { value: '7d' }, '近 7 天'),
        h('option', { value: '30d' }, '近 30 天'),
        h('option', { value: 'all' }, '全部')),
      h('select', { className: 'wbx-select', value: task, onChange: event => setTask(event.target.value) },
        h('option', { value: '' }, '全部任务'),
        taskOptions.map(value => h('option', { key: value, value }, value))),
      h('select', { className: 'wbx-select', value: result, onChange: event => setResult(event.target.value) },
        h('option', { value: '' }, '全部结果'),
        h('option', { value: 'ok' }, '成功'),
        h('option', { value: 'failed' }, '失败')),
      h('select', { className: 'wbx-select', value: uid, onChange: event => setUid(event.target.value) },
        h('option', { value: '' }, '全部账号'),
        arr(p.accountOptions).map(item => h('option', { key: item.uid, value: item.uid }, item.name))),
      h('select', { className: 'wbx-select', value: String(limit), onChange: event => setLimit(Number(event.target.value)) },
        h('option', { value: '10' }, '10 条'),
        h('option', { value: '20' }, '20 条'),
        h('option', { value: '50' }, '50 条'),
        h('option', { value: '100' }, '100 条'),
        h('option', { value: '200' }, '200 条')),
      h(Btn, { mini: true, busy: history.loading, onClick: () => history.reload() }, '刷新')),
  },
    history.error ? h(Notice, { tone: 'bad' }, history.error) : null,
    history.loading && rows.length === 0 ? h(Skeleton, { rows: 4 }) : null,
    !history.loading && rows.length === 0 ? h(Empty, null, '该区间没有签到或活跃记录') : null,
    rows.length > 0
      ? h('div', { className: 'wbx-table-wrap' },
          h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null,
              h('th', null, '时间'), h('th', null, '账号'), h('th', null, '任务'),
              h('th', null, '触发'), h('th', null, '结果'), h('th', null, '说明'))),
            h('tbody', null, rows.map((row, index) => {
              const item = obj(row)
              const ok = item.ok === true
              return h('tr', { key: `${str(item.ts)}-${index}` },
                h('td', { className: 'wbx-mono' }, str(item.ts).replace('T', ' ').slice(0, 19)),
                h('td', { title: str(item.uid) }, str(item.nickname) || shortId(item.uid) || '—'),
                h('td', null, str(item.task) || '—'),
                h('td', null, str(item.trigger) || '—'),
                h('td', null, h(Chip, { tone: ok ? 'ok' : 'bad' }, ok ? '成功' : '失败')),
                h('td', { title: str(item.message), className: 'wbx-cell-wrap' }, str(item.message) || '—'))
            }))))
      : null,
  )
}

/** Ask the gateway for one account's export document and save it as a file. */
async function exportAccount(uid) {
  const result = await gw('/accounts/export', { query: { uid, download: true } })
  if (!result.ok) throw new Error(result.error || '导出失败')
  const doc = result.data
  if (!doc) throw new Error('导出内容为空')
  const text = typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2)
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `workbuddy-accounts-${uid.slice(0, 8)}.json`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function AccountsModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000
  const [tab, setTab] = React.useState('list')
  const [realm, setRealm] = React.useState('cn')
  const [query, setQuery] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState('')
  const [groupFilter, setGroupFilter] = React.useState('')
  const [errorFilter, setErrorFilter] = React.useState('')
  const [pool, setPool] = React.useState('all')
  const [selected, setSelected] = React.useState([])
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [editing, setEditing] = React.useState(null)
  /** Outbound identity the bulk switch applies; the gateway accepts workbuddy / vscode / cli. */
  const [productChoice, setProductChoice] = React.useState('workbuddy')

  const accounts = useLoader(async () => (await gwData('/accounts', { query: { realm: 'all' } })).payload, [], pollMs)
  const proxySlots = useLoader(async () => (await gwData('/proxy/slots')).payload, [], pollMs * 6)
  const realmInfo = useLoader(async () => (await gwData('/realm')).payload, [], pollMs * 6)
  const usageByAccount = useLoader(async () => (await gwData('/usage/by-account')).payload, [], pollMs * 4)
  // Key whitelists decide whether an account can be dispatched at all, so the
  // dispatch diagnosis needs them alongside the pool.
  const keySettings = useLoader(async () => (await gwData('/settings')).payload, [], pollMs * 4)

  const allRows = arr(accounts.data && accounts.data.accounts)
  const slotRows = arr(proxySlots.data && proxySlots.data.slots)

  // `reserveCreditsOverride` was added in gateway v2.4.2. The panel is a client for
  // whichever build is running, so a feature that needs a newer route must check the
  // version rather than assume it. Comparing numerically keeps 2.10 > 2.9 correct.
  const gatewayVersion = str(obj(props).gatewayVersion)
  const gatewaySupportsReserveOverride = (() => {
    const parse = text => str(text).replace(/^v/i, '').split('.').map(part => num(part) || 0)
    const [aMajor, aMinor] = parse(gatewayVersion)
    if (!aMajor) return true // unknown build: let the call decide, a 400 is harmless
    return aMajor > 2 || (aMajor === 2 && aMinor >= 4)
  })()

  const usageMap = React.useMemo(() => {
    const map = new Map()
    for (const row of arr(usageByAccount.data && usageByAccount.data.accounts)) {
      const item = obj(row)
      if (str(item.account)) map.set(str(item.account), item)
    }
    return map
  }, [usageByAccount.data])

  const realmRows = React.useMemo(
    () => allRows.filter(row => str(obj(row).realm) === realm),
    [allRows, realm],
  )

  const groupOptions = React.useMemo(() => {
    const set = new Set()
    for (const row of realmRows) if (str(obj(row).group)) set.add(str(obj(row).group))
    return [...set].sort()
  }, [realmRows])

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    return realmRows.filter(row => {
      const a = obj(row)
      if (groupFilter && str(a.group) !== groupFilter) return false
      if (errorFilter && str(a.lastError) !== errorFilter) return false
      if (pool !== 'all' && str(a.poolScope) !== pool) return false
      if (statusFilter) {
        if (statusFilter === 'enabled' && a.enabled !== true) return false
        if (statusFilter === 'disabled' && a.enabled === true) return false
        if (statusFilter === 'banned' && a.accountBanned !== true) return false
        if (statusFilter === 'cooldown' && a.inCooldown !== true) return false
        if (statusFilter === 'expired' && a.tokenExpired !== true && a.needRelogin !== true) return false
        // A revoked refresh token is its own state: the account still serves until
        // the access token runs out, so it would never match `expired`.
        if (statusFilter === 'nonrenewable' && a.nonRenewable !== true && a.refreshRevoked !== true) return false
      }
      if (needle) {
        const hay = [str(a.nickname), str(a.uid), str(a.note), str(a.group), str(a.lastError)].join(' ').toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [realmRows, query, statusFilter, groupFilter, errorFilter, pool])

  // Group the visible rows the way the reference page does: healthy first, then
  // everything that cannot serve right now.
  const groups = React.useMemo(() => {
    const able = []
    const unable = []
    for (const row of filtered) {
      if (accountActivityLabel(row).tone === 'ok') able.push(row)
      else unable.push(row)
    }
    return { able, unable }
  }, [filtered])

  const selectedSet = React.useMemo(() => new Set(selected), [selected])
  const groupRows = tab === 'disabled' ? groups.unable : groups.able

  // Bulk scope: ticked accounts, otherwise the current filter result.
  const scopeUids = React.useMemo(() => {
    const ticked = filtered.map(row => str(obj(row).uid)).filter(uid => selectedSet.has(uid))
    if (ticked.length > 0) return ticked
    return groupRows.map(row => str(obj(row).uid)).filter(Boolean)
  }, [filtered, selectedSet, groupRows])

  const enabledCount = groups.able.length
  const accountOptions = React.useMemo(
    () => realmRows.map(row => {
      const a = obj(row)
      return { uid: str(a.uid), name: str(a.nickname) || shortId(a.uid) }
    }).filter(item => item.uid),
    [realmRows],
  )
  const errorCodes = React.useMemo(() => {
    const set = new Set()
    for (const row of realmRows) if (str(obj(row).lastError)) set.add(str(obj(row).lastError))
    return [...set].sort()
  }, [realmRows])

  async function act(label, path, body, key) {
    setBusy(key || label)
    setNotice(null)
    try {
      // Balances are a snapshot the gateway re-reads only on request, and the
      // benefit routes here do not refresh it themselves — so the balance is
      // refreshed after the action, for the accounts that action touched.
      const before = creditSnapshot(allRows)
      const outcome = await gwAction(path, body)
      const receipts = arr(obj(outcome.payload).results)
      const settleUids = touchedUids(outcome.payload, settleTargets(path, body, receipts))
      // Re-reads only the accounts this route could have moved, then repaints. An
      // empty target list still reloads, and reports no refresh rather than a fake one.
      const settle = outcome.ok
        ? await settleCredits({ uids: settleUids, before, reloads: [accounts.reload] })
        : null
      if (!outcome.ok) await accounts.reload()

      const lines = []
      if (receipts.length > 0 && isBenefitRoute(path)) {
        lines.push(receipts.map(checkinReceiptText).join('；'))
      } else if (outcome.message) {
        lines.push(outcome.message)
      }
      if (settle && settle.message) lines.push(settle.message)

      if (!outcome.ok) {
        setNotice(actionNotice(label, outcome))
        return
      }
      // A sign-in whose every receipt was "今天已签到" granted nothing. Empty results
      // mean the gateway found no eligible account — also nothing collected. Neither
      // is a green success: both are the honest "today there was nothing to take".
      const benefit = isBenefitRoute(path)
      const nothingGranted = benefit
        && (receipts.length === 0 || !receipts.some(checkinWasFresh))
      const emptyBenefit = benefit && receipts.length === 0
      setNotice({
        tone: nothingGranted ? 'warn' : 'ok',
        text: emptyBenefit
          ? `${label}：网关没有返回可参与该福利的账号`
          : (lines.length > 0 ? `${label}：${lines.join(' · ')}` : `${label}已完成`),
      })
    } catch (error) {
      setNotice({ tone: 'bad', text: `${label}失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  function onAction(kind, account) {
    const a = obj(account)
    const uid = str(a.uid)
    const name = str(a.nickname) || shortId(uid)
    if (kind === 'toggle') {
      return act(`${a.enabled === true ? '停用' : '启用'} ${name}`, '/accounts/set',
        { uid, enabled: a.enabled !== true }, `${uid}:toggle`)
    }
    if (kind === 'test') return act(`测试 ${name}`, '/accounts/test', { uids: [uid] }, `${uid}:test`)
    if (kind === 'refresh') return act(`刷新凭证 ${name}`, '/accounts/refresh', { uid }, `${uid}:refresh`)
    if (kind === 'sync') return act(`同步昵称 ${name}`, '/accounts/sync-profile', { uid }, `${uid}:sync`)
    if (kind === 'export') {
      // `/accounts/export` is registered on GET only, and its job is to hand the
      // browser a file — so open the Host passthrough as a download instead of
      // POSTing an action that would 404.
      setBusy(`${uid}:export`)
      setNotice(null)
      exportAccount(uid)
        .then(() => setNotice({ tone: 'ok', text: `已导出 ${name} 的账号文件` }))
        .catch(error => setNotice({ tone: 'bad', text: `导出失败：${errText(error)}` }))
        .finally(() => setBusy(''))
      return undefined
    }
    if (kind === 'delete') return act(`删除 ${name}`, '/accounts/delete', { uid }, `${uid}:delete`)
  }

  /**
   * Refresh the balances of exactly `uids`, and say what moved.
   *
   * Routed through the same refresh the post-action settle uses, so "刷新积分"
   * refreshes the accounts the operator is looking at rather than sweeping the whole
   * pool, and reports the change instead of only claiming a refresh happened.
   */
  async function refreshScopeCredits(uids, label) {
    if (uids.length === 0) {
      setNotice({ tone: 'warn', text: '当前没有可刷新的账号' })
      return
    }
    setBusy('bulk-credits')
    setNotice(null)
    try {
      const before = creditSnapshot(allRows)
      const outcome = await refreshCredits(uids)
      if (!outcome.ok) {
        setNotice({ tone: outcome.busy ? 'warn' : 'bad', text: outcome.message })
        return
      }
      const movement = creditMovement(before, outcome.accounts, uids)
      const label2 = creditDeltaLabel(movement)
      await accounts.reload()
      setNotice({
        tone: 'ok',
        text: label2
          ? `${label} ${uids.length} 个账号：积分已变化 ${label2}`
          : `${label} ${uids.length} 个账号：积分已刷新（余额无变化）`,
      })
    } catch (error) {
      setNotice({ tone: 'bad', text: `刷新积分失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  function bulk(kind) {
    const uids = scopeUids
    if (kind === 'credits') return refreshScopeCredits(uids, '刷新积分')
    if (uids.length === 0) {
      setNotice({ tone: 'warn', text: '先勾选账号，或让当前列表非空' })
      return
    }
    const n = uids.length
    if (kind === 'enable') return act(`批量启用 ${n} 个`, '/accounts/set-all', { uids, enabled: true }, 'bulk-enable')
    if (kind === 'disable') return act(`批量停用 ${n} 个`, '/accounts/set-all', { uids, enabled: false }, 'bulk-disable')
    if (kind === 'test') return act(`批量测试 ${n} 个`, '/accounts/test', { uids }, 'bulk-test')
    if (kind === 'refresh') return act(`批量刷新凭证 ${n} 个`, '/accounts/refresh', { uids }, 'bulk-refresh')
    if (kind === 'sync') return act(`批量同步昵称 ${n} 个`, '/accounts/sync-profile', { uid: '' }, 'bulk-sync')
    if (kind === 'checkin') return act('Buddy 加油站签到', '/accounts/checkin', {}, 'bulk-checkin')
    if (kind === 'daily-chat') return act('每日活跃打卡', '/accounts/daily-chat', {}, 'bulk-daily-chat')
    if (kind === 'pool-text') return act(`移入文本池 ${n} 个`, '/accounts/set-all', { uids, poolScope: 'text' }, 'bulk-pool-text')
    if (kind === 'pool-media') return act(`移入媒体池 ${n} 个`, '/accounts/set-all', { uids, poolScope: 'media' }, 'bulk-pool-media')
    if (kind === 'delete') return act(`批量删除 ${n} 个`, '/accounts/delete', { uids }, 'bulk-delete')
    if (kind === 'product') {
      return act(`切换出站身份 ${n} 个`, '/accounts/product', { uids, product: productChoice }, 'bulk-product')
    }
    if (kind === 'export') {
      // One document per ticked account, so the operator gets the same files the
      // gateway's own per-row 导出 button produces.
      setBusy('bulk-export')
      setNotice(null)
      Promise.all(uids.map(uid => exportAccount(uid)))
        .then(() => setNotice({ tone: 'ok', text: `已导出 ${uids.length} 个账号文件` }))
        .catch(error => setNotice({ tone: 'bad', text: `导出失败：${errText(error)}` }))
        .finally(() => setBusy(''))
      return undefined
    }
  }

  const allTicked = groupRows.length > 0 && groupRows.every(row => selectedSet.has(str(obj(row).uid)))

  return h('div', { className: 'wbx-stack' },
    // sub-tabs
    h('div', { className: 'wbx-subtabs' },
      ACCOUNT_TABS.map(item => h('button', {
        key: item.id,
        type: 'button',
        className: 'wbx-subtab',
        'data-active': tab === item.id ? 'true' : 'false',
        'aria-selected': tab === item.id ? 'true' : 'false',
        role: 'tab',
        onClick: () => setTab(item.id),
      }, item.label)),
      h('span', { className: 'wbx-row-end' }),
      h(Btn, { mini: true, variant: 'quiet', onClick: () => { window.scrollTo({ top: 0, behavior: 'smooth' }) } }, '回到顶部'),
    ),

    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    accounts.error ? h(Notice, { tone: 'bad' }, accounts.error) : null,

    // 模型倍率 is about the two exits, not one realm, so neither the realm switch nor
    // the account filters above apply to it.
    tab === 'models' ? h(ModelsModule, { pollSeconds: p.pollSeconds }) : h('div', { className: 'wbx-stack' },
    // realm switch
    h('div', { className: 'wbx-realm-switch' },
      ['intl', 'cn'].map(value => h('button', {
        key: value,
        type: 'button',
        className: 'wbx-realm-btn',
        'data-selected': realm === value ? 'true' : 'false',
        'aria-pressed': realm === value ? 'true' : 'false',
        onClick: () => { setRealm(value); setSelected([]) },
      }, accountRealmLabel(value)))),

    h('div', { className: 'wbx-stack' },
          h('div', { className: 'wbx-filter-bar' },
            h('input', {
              className: 'wbx-input wbx-filter-search',
              placeholder: '搜索昵称、备注或 UID',
              value: query,
              onChange: event => setQuery(event.target.value),
            }),
            h('select', { className: 'wbx-select', value: statusFilter, onChange: event => setStatusFilter(event.target.value) },
              h('option', { value: '' }, '全部状态'),
              h('option', { value: 'enabled' }, '已启用'),
              h('option', { value: 'disabled' }, '已停用'),
              h('option', { value: 'cooldown' }, '冷却中'),
              h('option', { value: 'expired' }, '凭证过期'),
              h('option', { value: 'nonrenewable' }, '不可续期'),
              h('option', { value: 'banned' }, '已封禁')),
            h('select', { className: 'wbx-select', value: groupFilter, onChange: event => setGroupFilter(event.target.value) },
              h('option', { value: '' }, '全部分组'),
              groupOptions.map(value => h('option', { key: value, value }, value))),
            h('select', { className: 'wbx-select', value: errorFilter, onChange: event => setErrorFilter(event.target.value) },
              h('option', { value: '' }, '全部错误码'),
              errorCodes.map(value => h('option', { key: value, value }, value))),
            h('span', { className: 'wbx-muted' }, `显示 ${fmtInt(groupRows.length)} / ${fmtInt(realmRows.length)} 个账号`),
            (query || statusFilter || groupFilter || errorFilter || pool !== 'all')
              ? h(Btn, {
                  mini: true, variant: 'quiet',
                  onClick: () => { setQuery(''); setStatusFilter(''); setGroupFilter(''); setErrorFilter(''); setPool('all') },
                }, '清除筛选')
              : null,
          ),

          // row 1: create + acquire + refresh
          h('div', { className: 'wbx-action-rows' },
            h('div', { className: 'wbx-action-row' },
              h(Btn, { mini: true, variant: 'primary', busy: busy === '添加', onClick: () => setEditing({ kind: 'add' }) }, '添加'),
              h(Btn, { mini: true, busy: busy === 'API Key', onClick: () => setEditing({ kind: 'apikey' }) }, '+ API Key'),
              h(Btn, { mini: true, busy: busy === 'bulk-checkin', onClick: () => bulk('checkin') }, 'Buddy 加油站签到'),
              h(Btn, { mini: true, busy: busy === 'bulk-daily-chat', onClick: () => bulk('daily-chat') }, '扫描桌面客户端'),
              h(Btn, { mini: true, onClick: () => document.getElementById('wbx-activity-anchor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, '签到记录'),
              h(Btn, { mini: true, busy: busy === '导入', onClick: () => setEditing({ kind: 'import' }) }, '导入'),
              h(Btn, { mini: true, busy: busy === 'bulk-export', onClick: () => bulk('export') }, '导出'),
              h('span', { className: 'wbx-action-sep' }),
              h(Btn, { mini: true, busy: busy === 'bulk-credits', onClick: () => bulk('credits') }, '刷新积分'),
              h(Btn, { mini: true, busy: busy === 'bulk-refresh', onClick: () => bulk('refresh') }, '刷新凭证'),
              h(Btn, { mini: true, busy: busy === 'bulk-test', onClick: () => bulk('test') }, '测试'),
              h('select', {
                className: 'wbx-select',
                value: pool,
                title: '按号池筛选',
                onChange: event => setPool(event.target.value),
              },
                h('option', { value: 'all' }, '全部号池'),
                h('option', { value: 'text' }, '文本号池'),
                h('option', { value: 'media' }, '媒体号池')),
              h(Btn, { mini: true, busy: busy === 'bulk-pool-media', onClick: () => bulk('pool-media') }, '移入媒体池'),
              h(Btn, { mini: true, busy: busy === 'bulk-pool-text', onClick: () => bulk('pool-text') }, '移入文本池'),
            ),
            // row 2: identity + state
            h('div', { className: 'wbx-action-row' },
              h(Btn, { mini: true, busy: busy === '分配代理', onClick: () => setEditing({ kind: 'proxy' }) }, '分配代理'),
              h(Btn, { mini: true, busy: busy === 'bulk-product', onClick: () => bulk('product') },
                `切换所有出站身份: ${productChoice === 'vscode' ? 'VSC' : (productChoice === 'cli' ? 'CLI' : 'WB')}`),
              h('select', {
                className: 'wbx-select',
                value: productChoice,
                title: '选择要切换到的出站身份',
                onChange: event => setProductChoice(event.target.value),
              },
                h('option', { value: 'workbuddy' }, '桌面端 WB'),
                h('option', { value: 'vscode' }, 'VS Code'),
                h('option', { value: 'cli' }, 'CLI')),
              h(Btn, { mini: true, busy: busy === 'bulk-enable', onClick: () => bulk('enable') }, '启用'),
              h(Btn, { mini: true, busy: busy === 'bulk-disable', onClick: () => bulk('disable') }, '停用'),
              h(Btn, { mini: true, variant: 'quiet', busy: busy === 'bulk-delete', onClick: () => bulk('delete') }, '删除'),
              h(Btn, { mini: true, busy: busy === 'group-enable', onClick: () => bulk('enable') }, '当前分组启用'),
              h(Btn, { mini: true, busy: busy === 'group-disable', onClick: () => bulk('disable') }, '当前分组停用'),
              groupFilter
                ? h(Btn, { mini: true, variant: 'quiet', onClick: () => setGroupFilter('') }, `退出分组「${groupFilter}」`)
                : h('span', { className: 'wbx-muted' }, '选一个分组后可批量操作该组'),
            ),
          ),

          h('p', { className: 'wbx-muted' },
            `批量操作作用于勾选的账号（${fmtInt(scopeUids.length)} 个）；未勾选时作用于当前列表结果。`),

          h('div', { className: 'wbx-group-head' },
            h('span', { className: 'wbx-group-title' },
              tab === 'disabled' ? '当前禁用' : '账号列表',
              h('span', { className: 'wbx-muted' },
                `（${accountRealmLabel(realm)}共 ${fmtInt(realmRows.length)} 个，启用 ${fmtInt(enabledCount)} 个）`))),

          accounts.loading && allRows.length === 0 ? h(Skeleton, { rows: 5 }) : null,
          allRows.length === 0 ? h(Empty, null, '网关没有返回任何账号；请先用「添加」导入') : null,
          allRows.length > 0 && groupRows.length === 0
            ? h(Empty, null, tab === 'disabled' ? '当前没有禁用的账号或模型' : '当前筛选条件下没有可用账号')
            : null,

          groupRows.length > 0
            ? h('div', { className: 'wbx-table-wrap' },
                h('table', { className: 'wbx-table wbx-table--acct' },
                  h('thead', null, h('tr', null,
                    h('th', { className: 'wbx-td-check' },
                      h('input', {
                        type: 'checkbox',
                        checked: allTicked,
                        'aria-label': '全选当前列表',
                        onChange: () => setSelected(allTicked ? [] : groupRows.map(row => str(obj(row).uid))),
                      })),
                    h('th', null, '版本 / 档位'),
                    h('th', null, '账号'),
                    h('th', null, '状态'),
                    h('th', null, '活动'),
                    h('th', null, '出口'),
                    h('th', { className: 'wbx-num' }, '权重'),
                    h('th', null, '积分'),
                    h('th', { className: 'wbx-num' }, '请求'),
                    h('th', { className: 'wbx-num' }, 'TOKEN'),
                    h('th', { className: 'wbx-num' }, '缓存'),
                    h('th', null, '操作'))),
                  h('tbody', null, groupRows.map(row => {
                    const a = obj(row)
                    const uid = str(a.uid)
                    const usage = obj(usageMap.get(uid))
                    return h(AccountTableRow, {
                      key: uid,
                      account: a,
                      busy,
                      selected: selectedSet.has(uid),
                      proxySlots: slotRows,
                      requestCount: num(usage.requests),
                      tokenCount: num(usage.total_tokens),
                      cachedCount: num(usage.cached_tokens),
                      onToggle: id => setSelected(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id])),
                      onAction,
                      onSetProxy: (account, slotId) => act(
                        `设置出口 ${str(obj(account).nickname)}`,
                        '/accounts/set',
                        { uid: str(obj(account).uid), proxySlot: slotId },
                        `${str(obj(account).uid)}:proxy`,
                      ),
                      onWeight: (account, weight) => act(
                        `设置权重 ${str(obj(account).nickname)}`,
                        '/accounts/set',
                        { uid: str(obj(account).uid), weight: Number(weight) },
                        `${str(obj(account).uid)}:weight`,
                      ),
                      onTasksToggle: account => act(
                        `任务参与 ${str(obj(account).nickname)}`,
                        '/accounts/set',
                        { uid: str(obj(account).uid), tasksEnabled: obj(account).tasksEnabled !== true },
                        `${str(obj(account).uid)}:tasks`,
                      ),
                      onEdit: (account, field) => setEditing({
                        // 保留积分 goes through its own kind so the dialog can treat an
                        // empty box as "inherit" rather than as the string "null".
                        kind: field === 'reserve' ? 'reserve' : 'field',
                        field,
                        account,
                      }),
                      onCredits: account => setEditing({ kind: 'credits', account }),
                      // `reserveCreditsOverride` arrived in gateway v2.4.2; an older
                      // build answers /accounts/set with "nothing to update", so the
                      // link is hidden instead of failing when clicked.
                      supportsReserveOverride: gatewaySupportsReserveOverride,
                    })
                  }))))
            : null,

          // ---- 当前禁用（与参照图一致：表格下方的独立区块） ----
          h(Card, {
            title: `当前禁用（${accountRealmLabel(realm)}）`,
            sub: h('span', { className: 'wbx-muted' },
              '「账号封禁」需官方申诉；「上游限流」到点自动恢复；「本地停用」需手动启用；「日限额」次日零点恢复。'),
          },
            groups.unable.length === 0
              ? h(Empty, null, '当前没有禁用的账号或模型。')
              : h('div', { className: 'wbx-table-wrap' },
                  h('table', { className: 'wbx-table' },
                    h('thead', null, h('tr', null,
                      h('th', null, '账号'), h('th', null, '原因'), h('th', null, '错误码'))),
                    h('tbody', null, groups.unable.map(row => {
                      const a = obj(row)
                      return h('tr', { key: str(a.uid) },
                        h('td', { title: str(a.uid) }, str(a.nickname) || shortId(a.uid) || '—'),
                        h('td', null, disabledReason(a)),
                        h('td', { className: 'wbx-mono' }, str(a.lastError) || '—'))
                    })))),
          ),

          // ---- 派发健康 ----
          // Above the activity log on purpose: the log shows what ran, this shows the
          // account that never ran at all — which is the case the log cannot explain.
          h(DispatchCard, { accounts: allRows, apiKeys: arr(obj(keySettings.data).api_keys), realm }),

          // ---- 签到与活跃记录 ----
          h('div', { id: 'wbx-activity-anchor' }, h(ActivityPanel, { accountOptions, realm })),
        )),

    editing ? h('div', { className: 'wbx-modal-backdrop', onClick: () => setEditing(null) },
      h('div', { className: 'wbx-modal', onClick: event => event.stopPropagation() },
        h('h3', { className: 'wbx-modal-title' }, editingTitle(editing)),
        editing.kind === 'add'
          // 添加账号 is a flow, not a form: start → user authorises in a browser →
          // poll → the account lands in the pool. It needs its own component because
          // it holds a poll timer, and a form that closed itself after "start" would
          // leave the login half-finished with no way to see the result.
          ? h(AddAccountDialog, {
              realm,
              proxySlots: slotRows,
              onClose: () => setEditing(null),
              onAdded: async () => {
                await Promise.all([accounts.reload(), realmInfo.reload()])
              },
            })
          : h(EditForm, {
              editing,
              onClose: () => setEditing(null),
              act,
              busy,
              // The API-key dialog persists through the gateway itself, so it needs
              // a way to repaint the pool afterwards.
              onAdded: async () => {
                await Promise.all([accounts.reload(), realmInfo.reload()])
              },
            }))) : null,
  )
}

function editingTitle(editing) {
  const e = obj(editing)
  if (e.kind === 'add') return '添加账号'
  if (e.kind === 'apikey') return '添加 API Key'
  if (e.kind === 'import') return '导入账号'
  if (e.kind === 'proxy') return '分配代理出口'
  if (e.kind === 'identity') return '切换所有出站身份'
  if (e.kind === 'credits') return `积分明细 · ${str(obj(e.account).nickname) || shortId(obj(e.account).uid)}`
  if (e.kind === 'field') {
    const label = e.field === 'note' ? '备注' : '分组'
    return `编辑${label} · ${str(obj(e.account).nickname) || shortId(obj(e.account).uid)}`
  }
  if (e.kind === 'reserve') {
    return `保留积分覆盖 · ${str(obj(e.account).nickname) || shortId(obj(e.account).uid)}`
  }
  return '操作'
}

/**
 * One account's credit detail — read live, not from the row that was clicked.
 *
 * The row's `credits` is whatever the last list poll saw, which can be hours old.
 * Opening the dialog therefore asks the gateway for `POST /accounts/credits/detail`
 * with `refresh: true`, which re-reads the balance and the package list upstream.
 * The row's snapshot is only the placeholder while that first read is in flight.
 */
function CreditsDetail(props) {
  const p = props || {}
  const account = obj(p.account)
  const uid = str(account.uid)
  const fallback = obj(account.credits)

  const detail = useLoader(async () => {
    if (!uid) throw new Error('这条账号没有 uid，无法读取积分明细')
    const result = await gw('/accounts/credits/detail', { method: 'POST', body: { uid, refresh: true } })
    if (!result.ok) throw new Error(result.error || '读取积分明细失败')
    const payload = obj(result.data)
    if (payload.ok === false) throw new Error(str(payload.error) || '读取积分明细失败')
    return payload
  }, [uid], 0)

  const credits = detail.data ? obj(detail.data.credits) : fallback
  const packages = arr(credits.packages)
  const stamp = str(credits.updated_iso)

  return h('div', { className: 'wbx-stack' },
    detail.error ? h(Notice, { tone: 'bad' }, detail.error) : null,
    detail.loading && !detail.data ? h(Skeleton, { rows: 3 }) : null,
    h(KV, { k: '可用积分', v: `${fmtCredits(credits.remain)} / ${fmtCredits(credits.size)}` }),
    h(KV, { k: '已用', v: fmtCredits(credits.used) }),
    h(KV, {
      k: '更新时间',
      v: stamp
        ? `${stamp}${detail.data ? '（本次已向上游重读）' : '（列表轮询快照）'}`
        : '—',
    }),
    packages.length === 0
      ? h(Empty, null, detail.loading ? '正在读取积分包明细…' : '上游没有返回任何积分包')
      : h('div', { className: 'wbx-table-wrap', style: { maxHeight: '46vh' } },
          h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null,
              h('th', null, '来源'), h('th', { className: 'wbx-num' }, '剩余'),
              h('th', { className: 'wbx-num' }, '总额'), h('th', null, '到期'))),
            h('tbody', null, packages.slice(0, 200).map((row, index) => {
              const item = obj(row)
              const reason = str(item.grant_reason) || str(item.name) || '—'
              return h('tr', { key: index },
                h('td', { title: `${str(item.name)} · ${str(item.grant_reason)}` }, reason),
                h('td', { className: 'wbx-num' }, fmtCredits(item.remain)),
                h('td', { className: 'wbx-num' }, fmtCredits(item.size)),
                h('td', null, str(item.expire_time) || str(item.cycle_end_time) || '—'))
            })))),
    h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, busy: detail.loading, onClick: () => detail.reload() }, '重新读取'),
      h('span', { className: 'wbx-row-end' }),
      h(Btn, { mini: true, onClick: p.onClose }, '关闭')),
  )
}

function EditForm(props) {
  const p = props || {}
  const e = obj(p.editing)
  const account = obj(e.account)
  const [value, setValue] = React.useState(
    e.kind === 'field'
      ? str(e.field === 'note' ? account.note : account.group)
      // The override is null when inheriting; show it as an empty box rather than
      // the string "null" so clearing and inheriting look identical to the user.
      : (e.kind === 'reserve'
          ? (account.reserveCreditsOverride === null || account.reserveCreditsOverride === undefined
              ? ''
              : String(account.reserveCreditsOverride))
          : (e.kind === 'identity' ? 'WB' : '')),
  )
  const credits = obj(account.credits)
  const packages = arr(credits.packages)

  if (e.kind === 'credits') return h(CreditsDetail, { account, onClose: p.onClose })

  // A static API key account is a different animal from the generic text forms
  // below: the gateway probes the key against the billing endpoint before saving,
  // rejects anything without the CodeBuddy `ck_`/`pt_` prefix, and files the
  // account under 国内版 only. A single free-text field cannot say any of that.
  if (e.kind === 'apikey') return h(AddApiKeyAccountDialog, { onClose: p.onClose, onAdded: p.onAdded })

  const copy = {
    // 保留积分覆盖 (gateway v2.4.2+): `null` inherits the global/分版本 保留量,
    // `0` lets the balance run to zero, a positive number keeps that much back.
    // Sent as a number or null — the gateway validates it on /accounts/set.
    reserve: { label: '保留积分覆盖', hint: '留空 = 继承全局设置；0 = 不保留；正整数 = 自定义留底', path: '', body: v => ({}) },
    import: { label: '账号 JSON', hint: '粘贴导出的账号 JSON（数组或对象）', path: '/accounts/import', body: v => { try { return { data: JSON.parse(v) } } catch { return { data: v } } } },
    proxy: { label: '代理地址', hint: '例如 http://user:pass@127.0.0.1:7890，留空为直连', path: '', body: v => ({}) },
    identity: { label: '出站身份', hint: 'WB / VSC / CLI', path: '', body: v => ({}) },
  }[e.kind] || { label: '值', hint: '', path: '', body: v => ({}) }

  if (e.kind === 'proxy') {
    return h('div', { className: 'wbx-stack' },
      h('p', { className: 'wbx-muted' }, '代理出口槽在「网关 → 代理出口槽」里维护；这里把当前筛选的账号批量指到一个槽。'),
      h(Field, { label: '代理槽', value, placeholder: '槽 id 或留空改直连', onChange: setValue }),
      h('div', { className: 'wbx-row' },
        h('span', { className: 'wbx-row-end' }),
        h(Btn, { mini: true, onClick: p.onClose }, '取消')),
    )
  }

  if (e.kind === 'identity') {
    return h('div', { className: 'wbx-stack' },
      h('p', { className: 'wbx-muted' },
        '官方有两套出站身份、两条配额线；某条满了可以切到另一条继续用。切换会立刻落盘。'),
      h('div', { className: 'wbx-row' },
        [['workbuddy', '桌面端 WB'], ['vscode', 'VS Code'], ['cli', 'CLI']].map(([value, label]) =>
          h('button', {
            key: value,
            type: 'button',
            className: 'wbx-realm-btn',
            'data-selected': value === 'workbuddy' ? 'true' : 'false',
            onClick: () => setValue(value),
          }, label))),
      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, onClick: p.onClose }, '取消'),
        h(Btn, {
          mini: true,
          variant: 'primary',
          busy: p.busy === 'modal',
          onClick: async () => {
            await p.act('切换出站身份', '/accounts/product', { product: value || 'workbuddy' }, 'modal')
            p.onClose()
          },
        }, '应用到当前列表')),
    )
  }

  return h('div', { className: 'wbx-stack' },
    h('p', { className: 'wbx-muted' }, copy.hint),
    e.kind === 'import'
      ? h('textarea', {
          className: 'wbx-input wbx-textarea',
          rows: 8,
          value,
          onChange: event => setValue(event.target.value),
        })
      : e.kind === 'reserve'
        ? h(Field, { label: copy.label, value, placeholder: '留空继承全局；0 表示不保留', onChange: setValue })
        : h(Field, { label: copy.label, value, onChange: setValue }),
    h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, onClick: p.onClose }, '取消'),
      h(Btn, {
        mini: true,
        variant: 'primary',
        busy: p.busy === 'modal',
        onClick: async () => {
          if (e.kind === 'field') {
            const key = e.field === 'note' ? 'note' : 'group'
            await p.act(`设置${key}`, '/accounts/set', { uid: str(account.uid), [key]: value }, 'modal')
          } else if (e.kind === 'reserve') {
            // Blank clears the override (inherit); otherwise it must be a whole
            // number of credits. `null` is what the gateway reads as "inherit".
            const text = str(value).trim()
            const override = text === '' ? null : Number(text)
            if (override !== null && (!Number.isFinite(override) || override < 0)) {
              setValue(text)
              return
            }
            await p.act('设置保留积分', '/accounts/set', { uid: str(account.uid), reserveCreditsOverride: override }, 'modal')
          } else {
            await p.act(copy.label, copy.path, copy.body(value), 'modal')
          }
          p.onClose()
        },
      }, '保存'),
    ),
  )
}






// ---------------------------------------------------------------------------
// 添加账号 — the OAuth login flow
//
// The gateway exposes the login as three calls, and the panel must drive all three
// or the account never arrives:
//
//   POST /accounts/login/start   → { state, authUrl } — a URL the user opens
//   GET  /accounts/login/poll?state=…  → { status: pending|ok|error|expired, … }
//   POST /accounts/login/cancel  → abandon a state
//
// Before this existed the 添加 button called only `start` and showed its JSON as a
// notice, so clicking it did nothing a user could act on: no link to open, no
// polling, no confirmation. This dialog is the missing second and third steps.
//
// It polls at 2s while open (the gateway's own poll is a cheap GET), gives up with
// an explanation rather than spinning forever, and always offers the auth URL as a
// real link in case the browser blocked the automatic open.
// ---------------------------------------------------------------------------
const ADD_ACCOUNT_POLL_MS = 2000
/** The gateway expires a login state after this long; stop polling before that. */
const ADD_ACCOUNT_TIMEOUT_MS = 5 * 60 * 1000

function AddAccountDialog(props) {
  const p = props || {}
  /** '' | 'starting' | 'waiting' | 'done' | 'failed' */
  const [phase, setPhase] = React.useState('')
  const [error, setError] = React.useState('')
  const [session, setSession] = React.useState(null)
  const [status, setStatus] = React.useState('')
  const [pollCount, setPollCount] = React.useState(0)
  const [realmChoice, setRealmChoice] = React.useState(str(p.realm) === 'intl' ? 'intl' : 'cn')
  const [platform, setPlatform] = React.useState('CLI')
  const [slot, setSlot] = React.useState('')
  const timerRef = React.useRef(null)
  const startedAtRef = React.useRef(0)

  const slots = arr(p.proxySlots)
  const waiting = phase === 'waiting'

  function stopPolling() {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  // Always stop the timer when the dialog goes away — a poll that outlives its
  // dialog would keep hitting the gateway from a component nobody can see.
  React.useEffect(() => () => stopPolling(), [])

  async function poll(state) {
    try {
      const result = await gwData('/accounts/login/poll', { query: { state } })
      const payload = obj(result.payload)
      const next = str(payload.status)
      setStatus(str(payload.message) || next)
      if (next === 'ok' || payload.ok === true) {
        stopPolling()
        setPhase('done')
        if (typeof p.onAdded === 'function') await p.onAdded()
        return
      }
      if (next === 'error' || next === 'expired' || next === 'unknown') {
        stopPolling()
        setPhase('failed')
        setError(str(payload.message) || '登录未完成，请重新开始')
        return
      }
      if (Date.now() - startedAtRef.current > ADD_ACCOUNT_TIMEOUT_MS) {
        stopPolling()
        setPhase('failed')
        setError('等待超时（5 分钟）——请关闭后重新点「添加」，用新的链接再试。')
        return
      }
      setPollCount(count => count + 1)
      timerRef.current = setTimeout(() => { void poll(state) }, ADD_ACCOUNT_POLL_MS)
    } catch (caught) {
      // A transient poll failure must not kill the flow: the user may still be in
      // the browser. Keep waiting and show the reason.
      setStatus(`轮询出错，继续等待：${errText(caught)}`)
      if (Date.now() - startedAtRef.current > ADD_ACCOUNT_TIMEOUT_MS) {
        stopPolling()
        setPhase('failed')
        setError('等待超时（5 分钟）。')
        return
      }
      timerRef.current = setTimeout(() => { void poll(state) }, ADD_ACCOUNT_POLL_MS * 2)
    }
  }

  async function begin() {
    stopPolling()
    setPhase('starting')
    setError('')
    setStatus('')
    setSession(null)
    setPollCount(0)
    try {
      const body = { realm: realmChoice, platform }
      if (slot) body.proxySlot = slot
      const result = await gwAction('/accounts/login/start', body)
      if (!result.ok) throw new Error(result.message)
      const started = obj(result.payload)
      if (!str(started.authUrl) || !str(started.state)) {
        throw new Error('网关没有返回授权链接（authUrl/state）')
      }
      setSession(started)
      setPhase('waiting')
      startedAtRef.current = Date.now()
      // Opening a tab is a convenience, not the mechanism: `window.open` is blocked
      // in plenty of contexts, so the URL stays on screen as a link either way.
      try { window.open(str(started.authUrl), '_blank', 'noopener') } catch { /* link remains */ }
      timerRef.current = setTimeout(() => { void poll(str(started.state)) }, ADD_ACCOUNT_POLL_MS)
    } catch (caught) {
      setPhase('failed')
      setError(errText(caught))
    }
  }

  async function cancel() {
    stopPolling()
    const state = session && str(session.state)
    if (state) {
      // Best effort: a failed cancel is not worth blocking the dialog close on.
      try { await gwAction('/accounts/login/cancel', { state }) } catch { /* ignore */ }
    }
    setPhase('')
    setSession(null)
    setStatus('')
  }

  const authUrl = session ? str(session.authUrl) : ''

  return h('div', { className: 'wbx-stack' },
    // ---- explanation ----
    h('p', { className: 'wbx-muted' },
      '用浏览器完成一次 WorkBuddy 登录，登录成功后账号会自动加入号池。整个过程不需要手动复制 token。'),

    phase === 'done'
      ? h(Notice, { tone: 'ok' }, '账号已添加，列表马上刷新。')
      : null,
    error ? h(Notice, { tone: 'bad' }, error) : null,

    // ---- choices (only before starting) ----
    !phase || phase === 'failed'
      ? h('div', { className: 'wbx-update-grid' },
          h(SelectField, {
            label: '版本',
            value: realmChoice,
            options: [
              { value: 'cn', label: '国内版' },
              { value: 'intl', label: '国际版' },
            ],
            onChange: setRealmChoice,
          }),
          h(SelectField, {
            label: '客户端标识',
            value: platform,
            options: [
              { value: 'CLI', label: 'CLI（默认）' },
              { value: 'workbuddy', label: 'WorkBuddy 桌面版' },
              { value: 'vscode', label: 'VS Code 插件' },
            ],
            onChange: setPlatform,
          }),
          slots.length > 0
            ? h(SelectField, {
                label: '代理出口（可选）',
                value: slot,
                options: [{ value: '', label: '直连（不绑定）' }].concat(
                  slots.map(row => {
                    const item = obj(row)
                    return { value: str(item.id), label: str(item.label) || str(item.id) }
                  }),
                ),
                onChange: setSlot,
              })
            : null)
      : null,

    // ---- the link to open ----
    authUrl
      ? h('div', { className: 'wbx-stack' },
          h('p', { className: 'wbx-field-label' }, '在浏览器打开这个地址并完成登录：'),
          h('div', { className: 'wbx-row' },
            h('a', {
              className: 'wbx-update-link',
              href: authUrl,
              target: '_blank',
              rel: 'noreferrer',
            }, '打开授权页面 ↗'),
            h(Btn, { mini: true, variant: 'quiet', onClick: () => { void copyText(authUrl) } }, '复制链接')),
          h('p', { className: 'wbx-muted wbx-mono', style: { wordBreak: 'break-all' } }, authUrl))
      : null,

    // ---- live status ----
    waiting
      ? h('div', { className: 'wbx-row' },
          h(Pill, { tone: 'warn' }, '等待授权'),
          h('span', { className: 'wbx-muted' }, status || '已发起登录，等待浏览器完成…'),
          pollCount > 0 ? h('span', { className: 'wbx-muted' }, `· 已检查 ${fmtInt(pollCount)} 次`) : null)
      : null,

    phase === 'done'
      ? h('div', { className: 'wbx-row' },
          h(Pill, { tone: 'ok' }, '已添加'),
          h(Btn, { mini: true, variant: 'primary', onClick: p.onClose }, '完成'))
      : h('div', { className: 'wbx-row' },
          !waiting
            ? h(Btn, {
                mini: true,
                variant: 'primary',
                busy: phase === 'starting',
                onClick: begin,
              }, phase === 'failed' ? '重新开始' : '开始登录')
            : null,
          waiting ? h(Btn, { mini: true, variant: 'quiet', onClick: cancel }, '取消登录') : null,
          waiting ? null : h(Btn, { mini: true, variant: 'quiet', onClick: p.onClose }, '关闭')),
  )
}

/**
 * Copy text to the clipboard.
 *
 * `navigator.clipboard` needs a secure context and permission, so the fallback is
 * the old selection trick — the auth URL is long and hand-copying it is the one
 * thing that would make this flow painful.
 */
async function copyText(text) {
  const value = str(text)
  if (!value) return
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(value)
      return
    }
  } catch { /* fall through */ }
  try {
    const area = document.createElement('textarea')
    area.value = value
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  } catch { /* nothing else to try */ }
}

// ---------------------------------------------------------------------------
// 添加 API Key 账号 — 静态密钥（CodeBuddy 签发）
//
// The gateway's `/accounts/add-api-key` is deliberately strict, and the panel has
// to surface all three rules or the user just sees a 400 with no path forward:
//
//   * the field is `key` (not `apiKey` — that mismatch made the old button fail
//     every time with "key is required");
//   * the value must carry the CodeBuddy `ck_` / `pt_` prefix, because these keys
//     cannot go through the device flow at all;
//   * the account is filed under 国内版 — the gateway hard-codes `realm: "cn"`.
//     国际版 has no static-key path; that exit only accepts an OAuth sign-in.
//
// Saving is "probe first, then persist": the gateway tests the key against the
// billing endpoint and refuses to write an account whose probe fails, so a bad key
// can never reach the pool and start failing requests one by one.
// ---------------------------------------------------------------------------
function AddApiKeyAccountDialog(props) {
  const p = props || {}
  const [key, setKey] = React.useState('')
  const [nickname, setNickname] = React.useState('')
  const [uid, setUid] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  const [done, setDone] = React.useState(false)

  const trimmed = str(key).trim()
  // Mirror the gateway's own prefix test so the user learns the rule before the
  // round trip, not from a 400.
  const looksStatic = /^(ck_|pt_)/.test(trimmed)

  async function save() {
    if (!trimmed) {
      setNotice({ tone: 'bad', text: '请粘贴 API Key' })
      return
    }
    if (!looksStatic) {
      setNotice({ tone: 'bad', text: '这不是静态 API Key：应以 ck_ 或 pt_ 开头（CodeBuddy API 控制台签发）' })
      return
    }
    setBusy('save')
    setNotice(null)
    try {
      // Called directly rather than through `act`: the gateway's rejection here is
      // the *probe* result ("the key did not pass the balance probe: …"), and that
      // sentence is the only thing that tells the user whether the key is wrong or
      // the account is out of credit. `act` collapses it into a generic notice.
      const outcome = await gwAction('/accounts/add-api-key', {
        key: trimmed,
        ...(str(nickname).trim() ? { nickname: str(nickname).trim() } : {}),
        ...(str(uid).trim() ? { uid: str(uid).trim() } : {}),
      })
      if (!outcome.ok) {
        setNotice({ tone: 'bad', text: `添加失败：${str(outcome.message) || '网关拒绝了这把 Key'}` })
        return
      }
      setDone(true)
      if (typeof p.onAdded === 'function') await p.onAdded()
    } catch (error) {
      setNotice({ tone: 'bad', text: `添加失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  return h('div', { className: 'wbx-stack' },
    h('p', { className: 'wbx-muted' },
      '粘贴 CodeBuddy API 控制台签发的静态 Key（ck_ / pt_ 开头）。保存前网关会拿它打一次额度端点校验，'
      + '校验不过不会落盘。'),
    h(Notice, { tone: 'info' },
      '静态 Key 只能归到「国内版」。国际版没有静态 Key 通道，请用「添加」走浏览器登录。'),
    notice ? h(Notice, { tone: notice.tone }, notice.text) : null,
    done ? h(Notice, { tone: 'ok' }, '已添加；账号列表刷新后可见。') : null,
    h(Field, {
      label: 'API Key',
      type: 'password',
      value: key,
      placeholder: 'ck_... 或 pt_...',
      onChange: setKey,
    }),
    h('div', { className: 'wbx-row' },
      h(Field, {
        label: '备注名（可选）',
        value: nickname,
        placeholder: '留空则由网关生成',
        onChange: setNickname,
      }),
      h(Field, {
        label: 'UID（可选，Key 无法解析时填写）',
        value: uid,
        placeholder: '留空则从 Key 推导',
        onChange: setUid,
      })),
    h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, onClick: p.onClose }, done ? '完成' : '取消'),
      done ? null : h(Btn, { mini: true, variant: 'primary', busy: busy === 'save', onClick: save }, '校验并添加')),
  )
}
