// One workspace is mounted per selected provider. Replacing the transport
// remounts it to prevent showing the previous DSH connection's account data.
function ChannelWorkspace({ channel, tab, directory, attempts, onOpenTab }) {
  const provider = channel.id
  const { rpc } = directory
  const accounts = useLoader(async () => {
    const result = await rpc('account.list', { provider })
    if (!Array.isArray(result?.accounts)) throw new Error('账号列表读取失败。')
    return result.accounts.filter(row => typeof row?.id === 'string' && row.id && (!row.provider || row.provider === provider)).map((row, index) => ({
      id: row.id,
      nickname: str(row.nickname) || '账号 ' + (index + 1),
      enabled: row.enabled !== false,
      expiresAt: row.expiresAt,
      refreshable: row.refreshable === true,
      modelRateLimits: obj(row.modelRateLimits),
    }))
  }, [provider, rpc], 45000)
  const rows = arr(accounts.data)
  const names = useMemo(() => new Map(rows.map(row => [row.id, row.nickname])), [accounts.data])
  const usage = useChannelUsage(rpc, provider, tab)
  const forceBalance = useRef(false)
  const balanceLoader = useLoader(async () => {
    const payload = forceBalance.current ? { provider, force: true } : { provider }
    forceBalance.current = false
    const data = await rpc('credits.balances', payload, 90000)
    if (!Array.isArray(data?.accounts)) throw new Error('额度读取失败。')
    return { rows: data.accounts.filter(row => row?.accountId), at: Date.now() }
  }, [rpc, provider], 0, tab === 'balances' && rows.length > 0)
  const balances = {
    ...balanceLoader,
    refresh() {
      forceBalance.current = provider === 'gemini'
      return balanceLoader.reload()
    },
  }
  const balanceRows = arr(balances.data?.rows).filter(row => names.has(row.accountId))
  const balanceMap = new Map(balanceRows.map(row => [row.accountId, row.balance]))
  const status = obj(directory.data?.[provider])
  const shared = { channel, directory, accounts, rows, names, balances, balanceRows, balanceMap, usage, status, onOpenTab }

  let page
  if (tab === 'accounts') page = h(ChannelAccountsModule, { ...shared, attempts })
  else if (tab === 'models') page = h(ChannelCatalog, shared)
  else if (tab === 'usage') page = h(ChannelUsage, shared)
  else if (tab === 'balances') page = h(ChannelBalances, shared)
  else if (tab === 'automation' && channel.claim) page = h(ChannelAutomation, shared)
  else page = h(ChannelOverview, shared)

  return h('div', { className: 'wbx-stack wbx-channel' },
    directory.error ? h(ChannelReadError, { result: directory }) : null,
    accounts.error ? h(ChannelReadError, { result: accounts }) : null,
    page)
}

function ChannelReadError({ result }) {
  return h(Notice, { tone: 'warn' }, h('div', { className: 'wbx-row', role: 'alert' },
    result.error,
    h(Btn, { mini: true, busy: result.loading, onClick: result.reload }, '重试')))
}

function ChannelSelect({ label, value, choices, onChange }) {
  return h('select', { className: 'wbx-select', value, 'aria-label': label, onChange: event => onChange(event.target.value) },
    h('option', { value: '' }, label),
    choices.map(([id, text]) => h('option', { key: id, value: id }, text)))
}

function ChannelSegments({ values, selected, onSelect, label }) {
  return h('div', { className: 'wbx-segmented', role: 'group', 'aria-label': label }, values.map(([value, text]) =>
    h('button', {
      type: 'button', key: value, className: 'wbx-seg', 'aria-pressed': value === selected,
      'data-selected': value === selected ? 'true' : 'false', onClick: () => onSelect(value),
    }, text)))
}

function ChannelOverview({ channel, status, directory, rows, accounts, usage, names, balances, balanceRows, onOpenTab }) {
  const [changing, setChanging] = useState(false)
  const [error, setError] = useState('')
  const enabled = status.accounts?.enabled ?? rows.filter(account => account.enabled).length
  const total = accounts.data ? rows.length : status.accounts?.total
  const knownModels = Number.isFinite(status.models?.total)
  const available = knownModels ? Math.max(0, status.models.total - num(status.models.disabled)) : null
  const hasAccounts = total > 0
  const closed = status.closed === true
  const ready = !!enabled && !closed && available > 0
  const totals = usage.data?.days?.[0]?.totals
  const unit = channel.unit || '积分'
  const values = balanceRows.map(row => row.balance?.total).filter(Number.isFinite)
  const byQuota = unit === '%'
  const amount = byQuota ? values.length : fmtCredits(values.reduce((sum, value) => sum + value, 0))

  async function toggleProvider() {
    const details = closed ? '启用全部账号并清空该渠道的禁用模型列表' : '停用全部账号并禁用该渠道的全部模型'
    if (!window.confirm('确认在 ' + channel.name + ' ' + details + '？')) return
    setChanging(true)
    setError('')
    try {
      await directory.rpc('provider.setEnabled', { provider: channel.id, enabled: closed }, 90000)
    } catch (err) {
      setError(errText(err))
    } finally {
      await Promise.all([directory.reload(), accounts.reload()])
      setChanging(false)
    }
  }

  function jump(tab, label, value, suffix, tone) {
    return h('button', { type: 'button', className: 'wbx-realm-card', onClick: () => onOpenTab(tab) },
      h('span', { className: 'wbx-realm-head' },
        h('strong', null, label), h('span', { className: 'wbx-row-end wbx-muted' }, '查看详情 ›')),
      h('span', { className: 'wbx-realm-foot' },
        h('span', { className: 'wbx-realm-v', 'data-tone': tone }, value ?? '—'),
        h('span', { className: 'wbx-realm-of' }, suffix)))
  }

  const balanceTime = balances.data ? '更新于 ' + fmtTime(balances.data.at, { seconds: false }) : ''
  const balanceLabel = byQuota ? '已读取额度的账号' : '剩余' + unit
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-overview-bar' },
      h('strong', null, channel.name), channel.org ? h('span', null, channel.org) : null,
      h(Pill, { tone: ready ? 'ok' : hasAccounts ? 'warn' : 'idle' },
        directory.error ? '状态未知' : closed ? '渠道已停用' : !hasAccounts ? '待登录' : !enabled ? '暂无就绪账号' : !available ? '等待模型目录' : '已接入'),
      h('span', { className: 'wbx-row-end' }),
      hasAccounts && knownModels ? h(Btn, { mini: true, busy: changing, disabled: !!directory.error || !!accounts.error,
        variant: closed ? 'primary' : 'quiet', onClick: toggleProvider }, closed ? '启用渠道' : '停用渠道') : null,
      h(Btn, { mini: true, variant: 'primary', onClick: () => onOpenTab('accounts') }, hasAccounts ? '管理账号' : '添加账号')),
    error ? h(Notice, { tone: 'bad' }, error) : null,
    h('div', { className: 'wbx-realm-cards' },
      jump('accounts', '就绪账号', total == null ? null : fmtInt(enabled), '/ ' + (total ?? '—') + ' 个账号', enabled ? 'ok' : 'idle'),
      jump('models', '启用模型', available, knownModels ? '/ ' + status.models.total + ' 个模型' : '目录待同步', 'accent'),
      jump('balances', balanceLabel, values.length ? amount : null, values.length ? balanceTime : hasAccounts ? '进入额度页查询' : '待登录', 'default')),
    balances.error ? h(ChannelReadError, { result: balances }) : null,
    usage.error ? h(ChannelReadError, { result: usage }) : null,
    h('div', { className: 'wbx-metric-row' },
      h(ChannelMetric, { label: '今日请求', value: totals && fmtInt(totals.requests), unit: '次' }),
      h(ChannelMetric, { label: '今日 Token', value: totals && fmtCompact(totals.inputTokens + totals.outputTokens), unit: 'Token' }),
      h(ChannelMetric, { label: '请求成功率', value: totals?.requests ? fmtPct(1 - totals.errors / totals.requests) : '—',
        tone: totals?.requests ? totals.errors ? 'warn' : 'ok' : undefined })),
    h(ChannelRecent, { usage, names }))
}

function ChannelMetric({ label, value, unit, tone }) {
  return h('div', { className: 'wbx-metric-cell' },
    h('p', { className: 'wbx-metric-k' }, label),
    h('div', { className: 'wbx-metric-v', 'data-tone': tone }, value ?? '—',
      unit && value != null ? h('span', { className: 'wbx-metric-unit' }, unit) : null))
}

const CHANNEL_CLAIM_STATES = {
  claimed: ['领取成功', 'ok'],
  'already-claimed': ['已领取', 'idle'],
  inactive: ['活动未开启', 'idle'],
  unconfirmed: ['未确认到账', 'warn'],
  failed: ['领取失败', 'bad'],
}

function ChannelClaimResults({ results, names }) {
  const pending = results.some(item => item.outcome.kind === 'unconfirmed')
  const needsActivation = results.some(item => item.outcome.actionRequired)
  const failed = results.filter(item => item.outcome.kind === 'failed').length
  return h('div', { className: 'wbx-stack' },
    failed ? h(Notice, { tone: 'bad' }, failed + ' 项领取失败，请检查账号登录状态。') : null,
    pending ? h(Notice, { tone: 'warn' }, '部分奖励尚未确认到账，请稍后刷新额度。') : null,
    needsActivation ? h(Notice, { tone: 'warn' }, '请先用待开通的账号登录官方客户端，再回来签到。') : null,
    h('div', { className: 'wbx-table-wrap wbx-channel-compact' },
      h('table', { className: 'wbx-table', style: { minWidth: '100%' }, 'aria-label': '本次手动签到结果' },
        h('thead', null, h('tr', null, ['账号', '本次签到', '获得奖励'].map(label => h('th', { key: label }, label)))),
        h('tbody', null, results.map(({ accountId, outcome }, index) => {
          // ZCode can return multiple grants in different units for one account.
          const [label, tone] = outcome.actionRequired ? ['待开通', 'warn'] : CHANNEL_CLAIM_STATES[outcome.kind]
          const name = names.get(accountId) || '已移除账号'
          const previous = outcome.coversToday === false && ['already-claimed', 'claimed'].includes(outcome.kind)
          const amount = outcome.kind === 'claimed' && outcome.credit > 0
            ? '+' + fmtCredits(outcome.credit) + (outcome.unit === 'token' ? ' Token' : ' 积分') : '—'
          return h('tr', { key: accountId + '-' + index },
            h('td', { title: name }, name),
            h('td', null, h(Pill, { tone }, label), previous ? ' 非今日轮次' : null),
            h('td', null, amount))
        })))))
}

function ChannelAutomation({ channel, directory, accounts, rows, names, balances, onOpenTab }) {
  const { rpc } = directory
  const provider = channel.id
  const manualOnly = provider === 'zcode'
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [results, setResults] = useState(null)
  const auto = useLoader(async () => {
    const data = await rpc('usage.autoCheckin', {})
    if (typeof data?.autoCheckin?.enabled !== 'boolean') throw new Error('自动签到状态读取失败。')
    return data.autoCheckin
  }, [rpc], 0, !manualOnly)
  const daily = useLoader(async () => {
    const data = await rpc('checkin.status', { provider }, 90000)
    const counts = data?.accounts
    if (data?.provider !== provider || !counts ||
      ![counts.confirmed, counts.notCheckedIn, counts.unknown].every(Number.isSafeInteger) ||
      counts.confirmed + counts.notCheckedIn + counts.unknown !== counts.total) {
      throw new Error('今日签到状态读取失败。')
    }
    return data
  }, [rpc, provider, rows.length], 0, channel.checkin === true && rows.length > 0)
  const automatic = auto.error ? null : auto.data
  const running = automatic?.running === true
  const recent = arr(automatic?.channels).find(item => item?.provider === provider)
  const counts = daily.error ? null : daily.data?.accounts
  const disabled = rows.filter(row => !row.enabled).length
  const locked = !!busy || running || (!manualOnly && auto.loading)

  // A global run can finish between two polls, including immediately after enabling it.
  const lastRun = useRef(null)
  useEffect(() => {
    if (!automatic) return
    const previous = lastRun.current
    lastRun.current = automatic.lastAt || 0
    if (previous === null || previous === lastRun.current || !rows.length) return
    if (channel.checkin) void daily.reload()
    if (balances.data) void balances.reload()
  }, [automatic, rows.length, channel.checkin, daily.reload, balances.data, balances.reload])

  // Only poll the local scheduler while a run is in progress.
  useEffect(() => {
    if (!running || auto.loading) return
    const timer = setTimeout(auto.reload, 3000)
    return () => clearTimeout(timer)
  }, [running, auto.loading, auto.reload])

  async function toggle(enabled) {
    const message = enabled ? '开启全部支持自动签到的渠道？今天尚未完成的渠道会立即尝试签到。'
      : '关闭全部支持自动签到的渠道的每日自动签到？'
    if (locked || !window.confirm(message)) return
    setBusy('toggle')
    setError('')
    try {
      const data = await rpc('usage.autoCheckin', { enabled })
      if (data?.autoCheckin?.enabled !== enabled) throw new Error('自动签到设置未生效。')
    } catch (err) {
      setError(errText(err))
    } finally {
      await auto.reload()
      setBusy('')
    }
  }

  async function claim() {
    if (locked || !rows.length || accounts.error) return
    if (disabled && !window.confirm('为 ' + channel.name + ' 全部账号签到？其中包含 ' + disabled + ' 个已停用账号。')) return
    setBusy('claim')
    setError('')
    setResults(null)
    try {
      const data = await rpc('credits.claimAll', { provider }, 180000)
      if (!Array.isArray(data?.results) || !data.results.length || data.results.some(item =>
        !names.has(item?.accountId) || !Object.hasOwn(CHANNEL_CLAIM_STATES, item?.outcome?.kind))) {
        throw new Error('未取得完整签到结果，请检查额度后再试。')
      }
      setResults(data.results)
      if (channel.checkin) void daily.reload()
      if (balances.data) void balances.reload()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy('')
    }
  }

  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-overview-bar' },
      h('strong', null, channel.name + ' 每日签到'),
      manualOnly ? h(Chip, null, '仅手动签到') : null,
      h('span', { className: 'wbx-row-end' }),
      h(Btn, { mini: true, onClick: () => onOpenTab('accounts') }, rows.length ? '管理账号' : '添加账号'),
      h(Btn, { mini: true, onClick: () => onOpenTab('balances') }, '查看额度')),
    error ? h(Notice, { tone: 'bad' }, error) : null,
    h(Card, { title: channel.name + ' 账号', sub: accounts.data ? rows.length + ' 个账号' + (disabled ? '，含 ' + disabled + ' 个已停用账号' : '') : '',
      side: h(React.Fragment, null,
        channel.checkin && rows.length ? h(Btn, { mini: true, busy: daily.loading, disabled: locked, onClick: daily.reload }, '刷新状态') : null,
        h(Btn, { variant: 'primary', busy: busy === 'claim', busyLabel: '正在签到',
          disabled: locked || !!accounts.error || !rows.length, onClick: claim }, '签到全部账号')) },
      accounts.loading && !accounts.data ? h(Skeleton, null) : null,
      accounts.data && !rows.length ? h(Empty, null, '请先添加 ' + channel.name + ' 账号。') : null,
      daily.error ? h(ChannelReadError, { result: daily }) : null,
      channel.checkin && rows.length ? h('div', { className: 'wbx-auto-grid-3' },
        h(AutoTile, { label: '今日已签', value: counts?.confirmed ?? '—', tone: counts?.confirmed ? 'ok' : undefined,
          sub: daily.data?.checkedAt ? '查询于 ' + fmtIso(daily.data.checkedAt) : null }),
        h(AutoTile, { label: '今日未签', value: counts?.notCheckedIn ?? '—', tone: counts?.notCheckedIn ? 'accent' : undefined }),
        h(AutoTile, { label: '状态未知', value: counts?.unknown ?? '—', tone: counts?.unknown ? 'warn' : undefined })) : null,
      results ? h(ChannelClaimResults, { results, names }) : null),
    manualOnly ? null : h(Card, { title: '全局自动签到', sub: '影响所有支持自动签到的渠道，ZCode 需手动签到。',
      side: h(React.Fragment, null,
        h(Btn, { mini: true, busy: auto.loading, disabled: !!busy, onClick: auto.reload }, '刷新'),
        automatic ? h(SwitchLine, { checked: automatic.enabled, disabled: locked, onChange: toggle }, '每日自动签到') : null) },
      auto.error ? h(ChannelReadError, { result: auto }) : null,
      auto.loading && !auto.data ? h(Skeleton, null) : null,
      automatic ? h('div', { className: 'wbx-row' },
        h(Pill, { tone: automatic.enabled ? 'ok' : 'idle' }, running ? '执行中' : automatic.enabled ? '已开启' : '已关闭'),
        recent ? h('span', null, channel.name + ' · ' + recent.text) : null,
        h('span', { className: 'wbx-muted' }, automatic.lastAt ? '上次执行 ' + fmtTime(automatic.lastAt, { seconds: false }) : '暂无执行记录')) : null))
}
