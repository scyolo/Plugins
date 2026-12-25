// Native discovery takes a provider ID. Only custom APIs take an endpoint and key.
const LOCAL_CLIENTS = { codex: 'Codex / ChatGPT', claude: 'Claude', gemini: 'Gemini', api: 'API 账号' }
const CLIENT_API_FORMATS = [
  { value: 'openai-chat', label: 'OpenAI Chat Completions', path: '/chat/completions' },
  { value: 'openai-responses', label: 'OpenAI Responses', path: '/responses' },
  { value: 'anthropic-messages', label: 'Anthropic Messages', path: '/messages' },
]
const CLIENT_QUOTA_WINDOWS = {
  five_hour: '5 小时', weekly: '每周',
  seven_day_fable: 'Fable 每周', seven_day_opus: 'Opus 每周', seven_day_sonnet: 'Sonnet 每周',
  seven_day_oauth_apps: 'OAuth 应用每周', primary_window: '主配额', secondary_window: '次配额',
}

async function clientAccountRequest(path, body, timeout = 20000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const response = await fetch(API_BASE + '/clients' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error', cache: 'no-store', signal: controller.signal,
    })
    const result = await response.json()
    if (!response.ok || !isObj(result) || result.error || result.ok === false) {
      throw Object.assign(new Error(), { code: result?.code })
    }
    return result
  } catch (error) {
    // Never echo server responses, URLs or input from an authorization flow.
    const message = error.name === 'AbortError' ? '账号服务响应超时，请刷新后重试。'
      : '无法完成请求，请检查 DSH 账号服务。'
    throw Object.assign(new Error(message), { code: error.code })
  } finally {
    clearTimeout(timer)
  }
}

function ClientQuota({ quota }) {
  const windows = new Map()
  if (isObj(quota.fiveHour)) windows.set('five_hour', quota.fiveHour)
  if (isObj(quota.weekly)) windows.set('weekly', quota.weekly)
  for (const item of arr(quota.windows)) {
    const id = str(item.id || item.name || item.model || item.kind)
    if (id) windows.set(id === 'seven_day' ? 'weekly' : id, item)
  }
  const balance = obj(quota.balance)
  const extra = obj(quota.extraUsage)
  const credit = balance.unlimited ? '不限量' : Number.isFinite(balance.amount)
    ? fmtCredits(balance.amount) + (balance.unit === 'credits' ? ' 积分' : str(balance.unit)) : ''
  return h(React.Fragment, null,
    h('div', { className: 'wbx-row wbx-muted' },
      quota.plan ? h('span', null, str(quota.plan)) : null,
      credit ? h('span', null, '余额 ' + credit) : null,
      quota.checkedAt ? h('span', null, '更新于 ' + fmtIso(quota.checkedAt)) : '尚未查询配额'),
    quota.status === 'error' ? h(Notice, { tone: 'warn' }, obj(quota.error).code === 'AUTH_REQUIRED'
      ? '授权已过期，请重新接入客户端。' : '配额查询失败，请稍后重试。') : null,
    extra.enabled && extra.unit === 'cents' && Number.isFinite(extra.used) ? h('div', { className: 'wbx-row' },
      h('span', null, '本月额外用量'),
      h('span', null, '已用 ' + fmtCredits(extra.used) + ' 美分'),
      Number.isFinite(extra.limit) ? h('span', { className: 'wbx-muted' }, '上限 ' + fmtCredits(extra.limit) + ' 美分') : null) : null,
    Array.from(windows, ([id, item]) => {
      const name = Object.hasOwn(CLIENT_QUOTA_WINDOWS, id) ? CLIENT_QUOTA_WINDOWS[id] : str(item.model || item.name || id)
      const left = Number.isFinite(item.remainingPercent) ? item.remainingPercent
        : Number.isFinite(item.usedPercent) ? 100 - item.usedPercent : null
      const amount = Number.isFinite(item.remainingAmount)
        ? fmtCredits(item.remainingAmount) + (item.unit ? ' ' + item.unit : '') : ''
      return h('div', { key: id, className: 'wbx-row' },
        h('span', null, name),
        left === null ? h('span', { className: 'wbx-muted' }, amount ? '剩余 ' + amount : '暂无额度数据')
          : h(React.Fragment, null,
              h(RatioBar, { ratio: left / 100, tone: left < 10 ? 'warn' : 'ok' }),
              h('span', null, '剩余 ' + fmtCredits(left) + '%' + (amount ? ' · ' + amount : ''))),
        item.resetsAt ? h('span', { className: 'wbx-muted' }, fmtIso(item.resetsAt) + ' 重置') : null)
    }))
}

function LocalClientForm({ provider, onImport, onClose, busy }) {
  const isApi = provider === 'api'
  const [baseUrl, setBaseUrl] = useState('')
  const [format, setFormat] = useState('openai-chat')
  const [apiKey, setApiKey] = useState('')
  const [label, setLabel] = useState('')
  const [modelText, setModelText] = useState('')
  const [error, setError] = useState('')
  const name = LOCAL_CLIENTS[provider]
  const protocol = CLIENT_API_FORMATS.find(option => option.value === format)
  function submit() {
    const input = { provider }
    if (isApi) {
      const url = baseUrl.trim()
      let parsed
      try { parsed = new URL(url) } catch { /* show the same validation error below */ }
      if (!parsed || !['http:', 'https:'].includes(parsed.protocol) || url.length > 2048 ||
        parsed.username || parsed.password || /[?#\x00-\x1f\x7f]/.test(url)) {
        setError('请填写 HTTP 或 HTTPS 基础地址，去掉用户名、密码、查询参数和片段。')
        return
      }
      if (!apiKey.trim() || apiKey.trim().length > 32768 || /[\x00-\x1f\x7f]/.test(apiKey.trim())) {
        setError('请填写有效的 API 密钥。')
        return
      }
      input.baseUrl = url
      input.format = format
      input.credentials = { apiKey: apiKey.trim() }
    }
    const models = [...new Set(modelText.split(/[\s,，]+/).filter(Boolean))]
    if (!models.length || models.length > 200 || models.some(id =>
      id.length > 240 || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(id) || id.startsWith('subscription:'))) {
      setError('请填写 1 至 200 个有效的上游模型 ID。')
      return
    }
    setError('')
    if (label.trim()) input.label = label.trim()
    onImport({ ...input, models })
  }
  return h(Card, { title: '接入 ' + name, sub: isApi ? '密钥将保存在本机。' : '确认后将在本机保存登录凭据副本。' },
    h('div', { className: 'wbx-grid' },
      isApi ? h(Field, { label: 'API 基础地址', type: 'url', placeholder: 'https://api.example.com/v1',
        value: baseUrl, disabled: busy, onChange: setBaseUrl, hint: '请求时自动追加 ' + protocol.path }) : null,
      isApi ? h(SelectField, { label: '接口协议', value: format, options: CLIENT_API_FORMATS,
        disabled: busy, onChange: setFormat }) : null,
      isApi ? h(Field, { label: 'API 密钥', type: 'password', value: apiKey, disabled: busy, onChange: setApiKey }) : null,
      h(Field, { label: '账号备注（可选）', value: label, disabled: busy, onChange: value => setLabel(value.slice(0, 120)) }),
      h(Field, { label: '上游模型 ID', className: isApi ? 'wbx-form-wide' : '', placeholder: '多个 ID 以逗号或空格分隔',
        value: modelText, disabled: busy, onChange: setModelText })),
    error ? h(Notice, { tone: 'bad' }, h('span', { role: 'alert' }, error)) : null,
    h('div', { className: 'wbx-row' },
      h(Btn, { variant: 'primary', onClick: submit, busy, busyLabel: '正在接入' }, '确认接入'),
      h(Btn, { disabled: busy, onClick: onClose }, '取消')))
}

function SubscriptionClients({ provider, title }) {
  const isApi = provider === 'api'
  const [accounts, setAccounts] = useState(null)
  const [candidates, setCandidates] = useState(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const disabled = !!busy || editing
  const enabled = arr(accounts).filter(account => account.enabled !== false)

  async function request(action, body) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(body?.id ? action + ':' + body.id : action || 'list')
    setError('')
    setCandidates(null)
    try {
      const path = '/subscriptions' + (action ? '/' + action : '') + (action === 'discover' ? '?provider=' + encodeURIComponent(provider) : '')
      const result = await clientAccountRequest(path, body, action === 'quota' ? 120000 : 15000)
      const rows = result.accounts ?? result.candidates
      if (!Array.isArray(rows)) throw new Error('无法读取客户端账号。')
      if (action === 'discover') {
        const found = rows.some(row => row?.provider === provider)
        setCandidates(found)
        setEditing(found)
      } else {
        setAccounts(rows.filter(row => row?.id && row.provider === provider))
        if (action === 'import-local' || action === 'import') setEditing(false)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
      inFlight.current = false
    }
  }

  useEffect(() => { void request('') }, [])
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-overview-bar' },
      h('strong', null, title),
      h(Btn, { className: 'wbx-row-end', mini: true, onClick: () => request(''), disabled, busy: busy === 'list' }, '刷新'),
      isApi ? h(Btn, { mini: true, variant: 'primary', disabled: !accounts || disabled, onClick: () => {
        setError('')
        setEditing(true)
      } }, '添加 API 账号')
        : h(Btn, { mini: true, variant: 'primary', onClick: () => request('discover'), disabled: !accounts || disabled,
          busy: busy === 'discover', busyLabel: '正在检测' }, '检测本机登录')),
    accounts?.length ? h('div', { className: 'wbx-stats wbx-trio' },
      h(Stat, { label: '账号总数', value: accounts.length }),
      h(Stat, { label: '已启用', value: enabled.length, tone: enabled.length ? 'ok' : 'idle' }),
      h(Stat, { label: '启用模型', value: enabled.reduce((sum, row) => sum + arr(row.models).length, 0) })) : null,
    error ? h(Notice, { tone: 'bad' }, h('span', { role: 'alert' }, error)) : null,
    editing ? h(LocalClientForm, { provider, busy: !!busy, onClose: () => {
      setEditing(false)
      setError('')
      setCandidates(null)
    }, onImport: body => request(isApi ? 'import' : 'import-local', body) }) : null,
    candidates === false ? h(Empty, null, '请先登录本机 ' + title + ' 客户端，再重新检测。') : null,
    accounts === null && !error ? h(Skeleton, null) : null,
    accounts?.length === 0 && candidates === null && !editing ? h(Empty, null,
      isApi ? '暂无已接入的 API 账号。' : '暂无已接入的 ' + title + ' 账号。') : null,
    arr(accounts).map(account => {
      const name = account.label && account.label !== provider ? str(account.label) : title
      const protocol = CLIENT_API_FORMATS.find(item => item.value === account.format)
      const active = account.enabled !== false
      const models = arr(account.models).map(model => typeof model === 'string' ? model : model?.id).filter(Boolean)
      return h(Card, {
        key: account.id, title: h('span', { className: 'wbx-acct-name' }, name),
        sub: 'ID · ' + account.id.slice(-6),
        side: h(React.Fragment, null,
          h(Chip, { tone: active ? 'ok' : 'idle' }, active ? '已启用' : '已停用'),
          h(Switch, { label: '启用 ' + name, checked: active, disabled,
            onChange: enabled => request('enabled', { id: account.id, enabled }) }),
          !isApi ? h(Btn, { mini: true, disabled, busy: busy === 'quota:' + account.id, busyLabel: '查询中',
            onClick: () => request('quota', { id: account.id }) }, '刷新配额') : null,
          h(Btn, { mini: true, variant: 'danger', disabled, busy: busy === 'remove:' + account.id, onClick: () => {
            const target = name + ' · ' + account.id.slice(-6)
            const copy = isApi ? '本机保存的 API 密钥' : '中枢保存的登录凭据副本'
            if (window.confirm('确认移除「' + target + '」及' + copy + '？')) request('remove', { id: account.id })
          } }, '移除')),
      },
        isApi ? h('div', { className: 'wbx-row' },
          h(Chip, { tone: 'accent' }, protocol?.label || str(account.format)),
          h('span', { className: 'wbx-muted wbx-account-summary-line' }, str(account.baseUrl)))
          : h(ClientQuota, { quota: obj(account.quota) }),
        models.length ? h('div', { className: 'wbx-row' },
          models.map(id => h(Chip, { key: id, title: id }, id))) : h('p', { className: 'wbx-muted' }, '暂无模型'))
    }))
}
