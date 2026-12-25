// Each account provider has an independent panel and a dedicated login attempt.
const CHANNEL_ACCOUNT_PROVIDERS = [
  { id: 'lobsterai', name: 'LobsterAI', org: '有道', claim: true },
  { id: 'qoder', name: 'Qoder', org: '国际版', claim: true, checkin: true },
  { id: 'qodercn', name: 'Qoder 中国版', org: '阿里云', claim: true, checkin: true },
  { id: 'trae', name: 'TRAE', org: '字节跳动', claim: true, checkin: true },
  { id: 'cline', name: 'Cline', unit: '美元' },
  { id: 'loomy', name: 'Loomy', org: '科大讯飞', claim: true },
  { id: 'raccoon', name: 'Raccoon', org: '商汤' },
  { id: 'minimax', name: 'MiniMax Code', org: 'minimax.cn', claim: true, checkin: true },
  { id: 'minimaxintl', name: 'MiniMax Code 国际版', org: 'minimax.io', claim: true, checkin: true },
  { id: 'zcode', name: 'ZCode', org: '智谱', claim: true, unit: 'Token' },
  { id: 'gemini', name: 'Gemini', org: 'Google Code Assist', unit: '%' },
]

function channelTabs(channel) {
  const tabs = [
    { id: 'overview', label: '总览' },
    { id: 'accounts', label: '账号' },
    { id: 'models', label: '模型' },
    { id: 'usage', label: '用量' },
    { id: 'balances', label: '额度' },
  ]
  if (channel.claim) tabs.push({ id: 'automation', label: '自动化' })
  if (channel.id === 'gemini') tabs.push({ id: 'clients', label: '本机客户端' })
  return tabs
}

function getChannelRpc(ctx) {
  let connection
  try { connection = ctx?.connection } catch { /* optional DSH service */ }
  try { connection ??= ctx?.get?.('connection') } catch { /* not connected yet */ }
  return typeof connection?.rpc?.call === 'function' ? connection.rpc : null
}

// Only the directory reads counts across providers. Account, model, quota and
// login requests belong to the selected provider and are mounted on demand.
function useChannelDirectory(ctx) {
  const [transport, setTransport] = useState(() => getChannelRpc(ctx))
  useEffect(() => {
    const timer = setInterval(() => setTransport(getChannelRpc(ctx)), 2000)
    return () => clearInterval(timer)
  }, [ctx])
  const rpc = useCallback(async (method, payload, timeout = 60000) => {
    if (!transport || getChannelRpc(ctx) !== transport) throw new Error('渠道连接已断开，请重新连接。')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const result = await transport.call('/api', 'workbuddy-channels', { method, payload }, controller.signal)
      if (getChannelRpc(ctx) !== transport) throw new Error()
      if (result?.ok === false) throw new Error()
      return result?.ok === true ? result.value : result
    } catch {
      throw new Error(controller.signal.aborted ? '渠道请求超时，请刷新后检查结果。' : '请求失败，请检查 DSH 渠道服务。')
    } finally {
      clearTimeout(timer)
    }
  }, [transport, ctx])
  const directory = useLoader(async () => {
    if (!transport) return {}
    const providers = CHANNEL_ACCOUNT_PROVIDERS.map(item => item.id)
    const result = await rpc('provider.status', { providers })
    if (!isObj(result?.statuses)) throw new Error('无法读取渠道状态。')
    return result.statuses
  }, [rpc], 0)
  return { ...directory, rpc, transport }
}

function ChannelAccountsModule({ channel, directory, attempts, accounts, rows, status, usage, balanceMap, onOpenTab }) {
  const provider = channel.id
  const { rpc, transport } = directory
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [zcodeProvider, setZcodeProvider] = useState('bigmodel')
  const [manualUrl, setManualUrl] = useState('')
  const [editing, setEditing] = useState(null)
  const [login, setLogin] = useState(() => {
    const saved = attempts.current.get(provider)
    return saved?.transport === transport ? saved : null
  })
  const mounted = useRef(true)
  const popup = useRef(null)
  const pending = useRef(false)
  const today = usage.data?.days?.[0]
  const byAccount = useMemo(() => new Map(channelUsageGroups(today ? [today] : [], false).map(item => [item.id, item])), [today])
  const canCancel = ['minimax', 'minimaxintl', 'trae'].includes(provider)
  const probeOnly = provider === 'loomy' || provider === 'zcode'
  const disabled = !!busy || !!login || !!accounts.error || !!editing
  const needle = query.trim().toLowerCase()
  const now = Date.now()
  const visible = rows.map((row, index) => ({
    ...row, index,
    expired: row.expiresAt > 0 && row.expiresAt <= now,
    limited: Object.entries(obj(row.modelRateLimits)).filter(([, until]) => until > now),
  })).filter(row => {
    if (filter === 'enabled' && !row.enabled) return false
    if (filter === 'disabled' && row.enabled) return false
    if (filter === 'refreshable' && !row.refreshable) return false
    if (filter === 'expired' && !row.expired) return false
    if (filter === 'limited' && !row.limited.length) return false
    return !needle || [row.id, row.nickname].some(value => value.toLowerCase().includes(needle))
  })
  const refreshTargets = visible.filter(row => probeOnly || row.refreshable)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      try { popup.current?.close() } catch { /* window already closed */ }
    }
  }, [])

  function refresh() {
    return Promise.all([directory.reload(), accounts.reload(), usage.reload()])
  }

  function finishLogin(tone, text) {
    if (attempts.current.get(provider) !== login) return
    attempts.current.delete(provider)
    if (!mounted.current) return
    setLogin(null)
    setManualUrl('')
    setMessage({ tone, text })
    void refresh()
  }

  useEffect(() => {
    if (!login || busy) return
    if (login.transport !== transport) {
      if (attempts.current.get(provider) === login) attempts.current.delete(provider)
      setLogin(null)
      setManualUrl('')
      setMessage({ tone: 'warn', text: '渠道连接已切换，请检查账号列表。' })
      return
    }
    let alive = true
    // The user may revisit this tab while the browser authorization page is starting.
    if (login.starting) {
      login.starting.then(next => {
        if (alive) setLogin(next)
      }, () => {
        if (!alive) return
        setLogin(null)
        setMessage({ tone: 'bad', text: '无法启动渠道登录，请重试。' })
      })
      return () => { alive = false }
    }
    let timer
    async function poll() {
      if (!alive || pending.current || attempts.current.get(provider) !== login) return
      if (Date.now() - login.startedAt >= 600000) {
        finishLogin('warn', '登录等待超时，请重新登录。')
        return
      }
      try {
        const result = await rpc('login.poll', { provider, accountId: login.accountId }, 30000)
        if (!alive || pending.current) return
        if (result?.done || result?.error) {
          if (result.success === true && !result.error) finishLogin('ok', '登录成功。')
          else finishLogin('bad', '登录未完成，请重新登录。')
          return
        }
      } catch {
        if (!alive || pending.current) return
        setMessage({ tone: 'warn', text: '暂时无法确认登录状态，正在重试。' })
      }
      timer = setTimeout(poll, 2500)
    }
    timer = setTimeout(poll, 2500)
    return () => { alive = false; clearTimeout(timer) }
  }, [login, busy, rpc, provider, transport])

  async function run(action, operation) {
    if (pending.current) return
    pending.current = true
    setBusy(action)
    setMessage(null)
    try {
      await operation()
    } catch (error) {
      if (mounted.current) setMessage({ tone: 'bad', text: errText(error) })
    } finally {
      pending.current = false
      if (mounted.current) setBusy('')
    }
  }

  async function startLogin() {
    const extra = provider === 'zcode' ? { zcodeProvider } : {}
    try {
      try {
        popup.current = window.open('about:blank', '_blank')
        if (popup.current) popup.current.opener = null
      } catch { popup.current = null }
      const attempt = { transport }
      attempt.starting = rpc('account.create', { provider, ...extra }, 90000).then(result => {
        if (typeof result?.accountId !== 'string' || !result.accountId) throw new Error('无法启动渠道登录。')
        const url = safeHubLink(result.loginUrl)
        if (result.loginUrl && !url) throw new Error('授权地址无效。')
        const next = { accountId: result.accountId, url, startedAt: Date.now(), transport }
        if (attempts.current.get(provider) === attempt) attempts.current.set(provider, next)
        return next
      })
      attempts.current.set(provider, attempt)
      let next
      try {
        next = await attempt.starting
      } catch (error) {
        if (attempts.current.get(provider) === attempt) attempts.current.delete(provider)
        throw error
      }
      if (!mounted.current) return
      setLogin(next)
      if (next.url && popup.current && !popup.current.closed) {
        try {
          popup.current.location.replace(next.url)
          popup.current = null
        } catch { /* the link remains available on the card */ }
      }
    } finally {
      try { popup.current?.close() } catch { /* best effort */ }
      popup.current = null
    }
  }

  async function cancelLogin() {
    if (canCancel) await rpc('login.cancel', { provider, accountId: login.accountId }, 30000)
    finishLogin('info', canCancel ? '已取消本次登录。' : '已停止等待，请关闭浏览器中的授权页。')
  }

  async function submitCallback() {
    await rpc('account.completeLogin', { accountId: login.accountId, url: manualUrl.trim() }, 30000)
    setManualUrl('')
    setMessage({ tone: 'info', text: '回调已提交，正在确认授权。' })
  }

  async function saveNickname() {
    const nickname = editing.nickname.trim()
    if (!nickname) return
    await rpc('account.update', { accountId: editing.id, patch: { nickname } })
    if (!mounted.current) return
    setEditing(null)
    await accounts.reload()
  }

  async function refreshVisible() {
    let failed = 0
    for (const row of refreshTargets) {
      if (!mounted.current) return
      try { await rpc('account.refresh', { accountId: row.id }, 90000) } catch { failed += 1 }
    }
    if (!mounted.current) return
    setMessage({ tone: failed ? 'warn' : 'ok', text: (probeOnly ? '检查' : '刷新') + '成功 ' + (refreshTargets.length - failed) + ' 个，失败 ' + failed + ' 个。' })
    await refresh()
  }

  function accountRow(account) {
    const { id, index, enabled, nickname } = account
    const expires = account.expiresAt ? fmtTime(account.expiresAt, { seconds: false }) : '—'
    const counter = byAccount.get(id)
    const balance = balanceMap.get(id)
    const limits = account.limited.map(([model, until]) => model + ' · ' + fmtTime(until, { seconds: false }) + ' 恢复')
    function change(method, payload) {
      void run(method + id, async () => {
        const result = await rpc(method, payload, 90000)
        if (!mounted.current) return
        if (method === 'account.test') {
          const latency = result?.ms ?? result?.latencyMs
          const model = result?.modelId ? ' · ' + result.modelId : ''
          const suffix = Number.isFinite(latency) ? ' · ' + Math.round(latency) + ' ms' : ''
          const reset = result?.resetTimeMs > Date.now() ? ' · 预计恢复于 ' + fmtTime(result.resetTimeMs, { seconds: false }) : ''
          const passed = result?.ok === true
          setMessage({ tone: passed ? 'ok' : 'bad', text: nickname + (passed ? ' 测试通过' : ' 测试未通过') + model + suffix + reset })
        } else {
          if (method === 'account.refresh') setMessage({ tone: 'ok', text: nickname + (probeOnly ? ' 凭据已检查。' : ' 凭据已刷新。') })
          await refresh()
        }
      })
    }
    function move(offset) {
      const orderedIds = rows.map(row => row.id)
      orderedIds.splice(index, 1)
      orderedIds.splice(index + offset, 0, id)
      change('account.reorder', { provider, orderedIds })
    }
    return h('tr', { key: id },
      h('td', { 'data-col': '优先级' }, h('div', { className: 'wbx-row' },
        h('strong', null, index + 1),
        rows.length > 1 ? h(Btn, { mini: true, disabled: disabled || !index, title: '上移 ' + nickname, onClick: () => move(-1) }, '上移') : null,
        rows.length > 1 ? h(Btn, { mini: true, disabled: disabled || index === rows.length - 1, title: '下移 ' + nickname, onClick: () => move(1) }, '下移') : null)),
      h('td', { 'data-col': '账号', title: nickname }, h('div', null,
        h('strong', null, nickname),
        account.refreshable ? h('div', { className: 'wbx-muted' }, '可刷新凭据') : null)),
      h('td', { 'data-col': '状态' }, h('div', { className: 'wbx-row' },
        h(Switch, { label: '启用 ' + nickname, checked: enabled, disabled,
          onChange: value => change('account.update', { accountId: id, patch: { enabled: value } }) }),
        h(Chip, { tone: enabled ? 'ok' : 'idle' }, enabled ? '已启用' : '已停用'),
        limits.length ? h(Chip, { tone: 'warn', title: limits.join('\n') }, limits.length + ' 个模型限额中') : null)),
      h('td', { 'data-col': '有效期' }, expires,
        account.expired ? h('div', null, h(Chip, { tone: 'warn' }, account.refreshable ? '已到期，可刷新' : '需重新登录')) : null),
      h('td', { 'data-col': '今日请求' }, today ? fmtInt(counter?.requests) : '—'),
      h('td', { 'data-col': '今日 Token' }, today ? channelTokenCount(counter || {}) : '—'),
      h('td', { 'data-col': '剩余额度' }, balance ? channelBalanceText(balance, channel) : '—'),
      h('td', { 'data-col': '操作' }, h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, disabled, busy: busy === 'account.test' + id, onClick: () => change('account.test', { accountId: id }) }, '测试'),
        probeOnly || account.refreshable ? h(Btn, { mini: true, disabled, busy: busy === 'account.refresh' + id,
          onClick: () => change('account.refresh', { accountId: id }) }, probeOnly ? '检查凭据' : '刷新凭据') : null,
        h(Btn, { mini: true, disabled, title: '修改 ' + nickname + ' 的备注', onClick: () => setEditing({ id, nickname }) }, '改名'),
        h(Btn, { mini: true, variant: 'danger', disabled, onClick: () => {
          if (window.confirm('确认删除「' + nickname + '」及其登录凭据？')) change('account.delete', { accountId: id })
        } }, '删除'))))
  }

  const columns = ['优先级', '账号', '状态', '有效期', '今日请求', '今日 Token', '剩余额度', '操作']
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-stats' },
      h(Stat, { label: '账号总数', value: accounts.data ? rows.length : '—' }),
      h(Stat, { label: '就绪账号', value: status.accounts?.enabled ?? '—', tone: 'ok' }),
      h(Stat, { label: '已停用', value: accounts.data ? rows.filter(row => !row.enabled).length : '—' }),
      h(Stat, { label: '可刷新凭据', value: accounts.data ? rows.filter(row => row.refreshable).length : '—' })),
    h(Card, { title: channel.name + ' 账号池', sub: channel.org,
      side: h(React.Fragment, null,
        status.closed ? h(Chip, { tone: 'warn' }, '渠道已停用') : null,
        h(Btn, { mini: true, busy: accounts.loading, disabled: !!busy, onClick: refresh }, '刷新'),
        h(Btn, { mini: true, disabled: !rows.length, onClick: () => onOpenTab('balances') }, '查看额度'),
        provider === 'zcode' ? h(ChannelSelect, { label: '选择登录站点', value: zcodeProvider,
          choices: [['bigmodel', 'BigModel'], ['zai', 'Z.ai']], onChange: value => setZcodeProvider(value || 'bigmodel') }) : null,
        h(Btn, { mini: true, variant: 'primary', busy: busy === 'login' || !!login?.starting, disabled,
          onClick: () => run('login', startLogin) }, '添加账号')) },
      message ? h(Notice, { tone: message.tone, onClose: () => setMessage(null) }, message.text) : null,
      editing ? h('form', { className: 'wbx-auto-sub', onSubmit: event => {
        event.preventDefault()
        if (!busy && !accounts.error) void run('rename', saveNickname)
      } },
        h(Field, { label: '账号备注', disabled: !!busy, value: editing.nickname,
          onChange: value => setEditing({ ...editing, nickname: value.slice(0, 120) }) }),
        h('div', { className: 'wbx-row' },
          h('button', { type: 'submit', className: 'wbx-btn wbx-btn--primary', disabled: !!busy || !!accounts.error || !editing.nickname.trim() }, '保存备注'),
          h(Btn, { disabled: !!busy, onClick: () => setEditing(null) }, '取消'))) : null,
      login?.accountId ? h('div', { className: 'wbx-auto-sub' },
        h('div', { className: 'wbx-row' },
          h('strong', { role: 'status' }, '等待授权…'),
          login.url ? h('a', { className: 'wbx-update-link', href: login.url, target: '_blank', rel: 'noopener noreferrer' }, '打开授权页') : null,
          h(Btn, { mini: true, busy: busy === 'cancel', disabled: !!busy, onClick: () => run('cancel', cancelLogin) }, '取消登录')),
        provider === 'gemini' ? h('div', { className: 'wbx-row' },
          h(Field, { type: 'password', value: manualUrl, label: '浏览器无法访问 localhost 时，可在此提交完整回调链接', onChange: setManualUrl }),
          h(Btn, { mini: true, disabled: !manualUrl.trim() || !!busy, onClick: () => run('callback', submitCallback) }, '提交回调')) : null) : null,
      rows.length ? h('div', { className: 'wbx-filter-bar' },
        h('input', { className: 'wbx-input wbx-filter-search', type: 'search', value: query, 'aria-label': '搜索账号',
          placeholder: '搜索账号名称或 ID', onChange: event => setQuery(event.target.value) }),
        h(ChannelSelect, { label: '全部状态', value: filter, choices: [['enabled', '已启用'], ['disabled', '已停用'], ['refreshable', '可刷新凭据'], ['expired', '已到期'], ['limited', '模型限额中']], onChange: setFilter }),
        h('span', { className: 'wbx-muted' }, visible.length + ' / ' + rows.length + ' 个账号'),
        h(Btn, { className: 'wbx-row-end', mini: true, disabled: disabled || !refreshTargets.length, busy: busy === 'refreshVisible',
          onClick: () => run('refreshVisible', refreshVisible) }, probeOnly ? '检查筛选内凭据' : '刷新筛选内凭据')) : null,
      accounts.loading && !accounts.data ? h(Skeleton, null) : null,
      visible.length ? h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table wbx-channel-accounts' },
        h('thead', null, h('tr', null, columns.map(label => h('th', { key: label }, label)))),
        h('tbody', null, visible.map(accountRow)))) : null,
      rows.length && !visible.length ? h(Empty, null, '没有匹配的账号。') : null,
      !login && accounts.data && !rows.length ? h(Empty, null, '尚未添加 ' + channel.name + ' 账号。') : null))
}
