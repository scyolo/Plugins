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

// The table below switches between the two views the reference page groups;
// 签到与活跃记录 is a stacked section rather than a tab, so it is not listed here.
const ACCOUNT_TABS = [
  { id: 'list', label: '账号列表' },
  { id: 'disabled', label: '当前禁用' },
]

/** Shorten a uuid to the 8-character form the gateway's panel shows. */
function shortId(value) {
  const text = str(value)
  return text ? text.slice(0, 8) : ''
}

function accountRealmLabel(realm) {
  const value = str(realm)
  if (value === 'intl') return '国际版'
  if (value === 'cn') return '国内版'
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

/** Why an account is currently not serving, for the 当前禁用 group. */
function disabledReason(account) {
  const a = obj(account)
  const state = accountState(a)
  // Derive from the shared state so this list can never call an account banned
  // while the table next to it paints the same account green.
  const tail = {
    账号封禁: ' · 需官方申诉',
    已停用: ' · 需手动启用',
    '已停用 · 任务中': ' · 不接流量但仍做任务',
    凭证失效: ' · 需重新登录',
    保留积分: ' · 保留额度未达门槛',
    日限额: ' · 次日 0 点恢复',
    积分限额: ' · 仅免费模型可用',
  }[state.label]
  return `${state.label}${tail || (state.title ? ` · ${state.title}` : '')}`
}

function AccountTableRow(props) {
  const p = props || {}
  const a = obj(p.account)
  const selected = p.selected === true
  const credits = obj(a.credits)
  const tier = obj(a.tier)
  const expiring = obj(credits.earliest_expiring)
  const activity = accountActivityLabel(a)
  const daysLeft = num(expiring.days_left)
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
        str(a.lastCheckin)
          ? h('span', { className: 'wbx-mini-chip', 'data-tone': 'ok' }, `Buddy 加油站·已领`)
          : h('span', { className: 'wbx-mini-chip' }, 'Buddy 加油站·未签'),
        str(a.lastDailyChat)
          ? h('span', { className: 'wbx-mini-chip' }, '成长计划·有记录')
          : h('span', { className: 'wbx-mini-chip' }, '成长计划·无本地记录'))),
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
          daysLeft > 0 && daysLeft <= 7
            ? h('span', { className: 'wbx-mini-chip', 'data-tone': 'warn' }, `${Math.round(daysLeft)}天内到期`)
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
    sub: `共 ${fmtInt(total)} 条`,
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

  const allRows = arr(accounts.data && accounts.data.accounts)
  const slotRows = arr(proxySlots.data && proxySlots.data.slots)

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
              h(Btn, { mini: true, variant: 'primary', busy: busy === '添加', onClick: () => act('添加', '/accounts/login/start', {}) }, '添加'),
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
                      onEdit: (account, field) => setEditing({ kind: 'field', field, account }),
                      onCredits: account => setEditing({ kind: 'credits', account }),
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

          // ---- 签到与活跃记录 ----
          h('div', { id: 'wbx-activity-anchor' }, h(ActivityPanel, { accountOptions })),
        ),

    editing ? h('div', { className: 'wbx-modal-backdrop', onClick: () => setEditing(null) },
      h('div', { className: 'wbx-modal', onClick: event => event.stopPropagation() },
        h('h3', { className: 'wbx-modal-title' }, editingTitle(editing)),
        h(EditForm, {
          editing,
          onClose: () => setEditing(null),
          act,
          busy,
        }))) : null,
  )
}

function editingTitle(editing) {
  const e = obj(editing)
  if (e.kind === 'apikey') return '添加 API Key'
  if (e.kind === 'import') return '导入账号'
  if (e.kind === 'proxy') return '分配代理出口'
  if (e.kind === 'identity') return '切换所有出站身份'
  if (e.kind === 'credits') return `积分明细 · ${str(obj(e.account).nickname) || shortId(obj(e.account).uid)}`
  if (e.kind === 'field') {
    const label = e.field === 'note' ? '备注' : '分组'
    return `编辑${label} · ${str(obj(e.account).nickname) || shortId(obj(e.account).uid)}`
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
      : (e.kind === 'identity' ? 'WB' : ''),
  )
  const credits = obj(account.credits)
  const packages = arr(credits.packages)

  if (e.kind === 'credits') return h(CreditsDetail, { account, onClose: p.onClose })

  const copy = {
    apikey: { label: 'API Key', hint: '粘贴静态 API Key 后保存', path: '/accounts/add-api-key', body: v => ({ apiKey: v }) },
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
          } else {
            await p.act(copy.label, copy.path, copy.body(value), 'modal')
          }
          p.onClose()
        },
      }, '保存'),
    ),
  )
}





