// ---------------------------------------------------------------------------
// CodeArts account-pool console.
//
// The built-in CodeArts service owns the adapter and account lifecycle.
// Reading the status snapshot is the only automatic request. Login,
// renewal, claims, model discovery, tests and preference changes are explicit
// user actions.
// ---------------------------------------------------------------------------

const CODEARTS_API = '/api/workbuddy-hub/codearts'
const CODEARTS_UPDATE_TYPES = [
  { value: 'none', label: '不检查' },
  { value: 'github', label: 'GitHub 仓库' },
  { value: 'manifest', label: 'JSON 清单 URL' },
  { value: 'npm', label: 'npm 包' },
  { value: 'file', label: '本地 JSON 清单' },
]

function codeartsName(account) {
  const row = obj(account)
  return str(row.label) || str(row.userName) || str(row.key).slice(0, 10) || '账号'
}

function codeartsFormatDate(value) {
  const raw = str(value)
  if (!raw) return '—'
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const numeric = /^\d{10,13}$/.test(raw) ? Number(raw) * (raw.length === 10 ? 1000 : 1) : NaN
  const date = new Date(Number.isFinite(numeric) ? numeric : raw)
  if (Number.isNaN(date.getTime())) return raw
  try {
    return date.toLocaleString('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    })
  } catch {
    return raw
  }
}

function codeartsDuration(milliseconds) {
  if (milliseconds === null || milliseconds === undefined) return '未提供'
  const value = Number(milliseconds)
  if (!Number.isFinite(value)) return '未提供'
  if (value <= 0) return '已到期'
  const minutes = Math.ceil(value / 60000)
  if (minutes < 60) return minutes + ' 分钟'
  const hours = Math.ceil(minutes / 60)
  if (hours < 48) return hours + ' 小时'
  return Math.ceil(hours / 24) + ' 天'
}

function codeartsLifecycleTone(value) {
  const tone = str(value)
  if (tone === 'ok' || tone === 'success') return 'ok'
  if (tone === 'warn') return 'warn'
  if (tone === 'danger' || tone === 'bad') return 'bad'
  if (tone === 'info') return 'accent'
  return 'idle'
}

function codeartsDeadline(label, value, hint) {
  return h('div', { className: 'wbx-kv', key: label },
    h('span', { className: 'wbx-kv-k' }, label),
    h('span', { className: 'wbx-kv-v', title: hint || undefined }, value || '—'))
}

async function codeartsRequest(path, { method = 'GET', body } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), method === 'GET' ? 45000 : 180000)
  try {
    const response = await fetch(CODEARTS_API + path, {
      method, credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: controller.signal,
      headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    // The legacy PATCH reply can contain a full account. We only need the
    // status code and will reload the public snapshot after a successful edit.
    if (method === 'PATCH' && response.ok) {
      await response.body?.cancel()
      return { ok: true }
    }
    const data = await response.json()
    // A batch can include both successful and failed accounts. Show each outcome.
    const batch = path === '/accounts/action' && Array.isArray(data?.results)
    if (!response.ok || !isObj(data) || (data.ok === false && !batch)) {
      if (path === '/token') throw new Error('导入失败，请核对临时凭证和到期时间。')
      const reason = typeof data?.error === 'string' ? data.error : data?.message
      throw new Error(reason || '请求失败（HTTP ' + response.status + '）')
    }
    return data
  } catch (error) {
    if (controller.signal.aborted) throw new Error('CodeArts 响应超时，请刷新后检查结果。')
    if (error instanceof SyntaxError || error instanceof TypeError) throw new Error('汇流中枢的 CodeArts 服务暂时不可达。')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function codeartsBalances(accounts) {
  return arr(accounts).map(row => row?.credits?.credits?.total?.remain)
    .filter(value => value != null && value !== '' && Number.isFinite(Number(value))).map(Number)
}

// Both composer slots share one poll while a conversation uses CodeArts.
function registerCodeArtsComposer(ctx) {
  const readers = new Set()
  let timer = null
  let reading = false
  const style = {
    color: 'var(--dsw-alias-label-tertiary, currentColor)', fontSize: '12px',
    fontVariantNumeric: 'tabular-nums', padding: '1px 8px', whiteSpace: 'nowrap',
    overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0,
  }

  async function refresh() {
    if (reading || document.visibilityState === 'hidden') return
    reading = true
    let view = null
    try {
      const data = await codeartsRequest('/status')
      if (data.provider?.id === 'codeart' && data.features?.dock !== false) {
        const balances = codeartsBalances(data.accounts)
        view = {
          count: balances.length,
          total: balances.reduce((sum, amount) => sum + amount, 0),
          models: arr(data.models),
        }
      }
    } catch { /* The host may still be handing over the provider. */ }
    finally { reading = false }
    for (const reader of readers) reader(view)
  }

  function useReading(active) {
    const [view, setView] = useState(null)
    useEffect(() => {
      if (!active) {
        setView(null)
        return
      }
      readers.add(setView)
      if (timer === null) {
        timer = setInterval(refresh, 30000)
        document.addEventListener('visibilitychange', refresh)
      }
      void refresh()
      return () => {
        readers.delete(setView)
        if (readers.size === 0) {
          clearInterval(timer)
          timer = null
          document.removeEventListener('visibilitychange', refresh)
        }
      }
    }, [active])
    return active ? view : null
  }

  function composerEntry(credits) {
    return function CodeArtsReading({ useProjection }) {
      let selection
      try {
        const models = useProjection?.('modelSelection')
        selection = models?.next ?? models?.lastUsed
      } catch { /* Projection is optional on older hosts. */ }
      const view = useReading(selection?.provider === 'codeart')
      if (!view) return null
      if (credits) {
        if (!view.count) return null
        return h('span', { style, title: 'CodeArts · 已读取 ' + view.count + ' 个账号的积分' }, '积分 ' + fmtCredits(view.total))
      }
      const id = str(selection.model)
      if (!id) return null
      const row = view.models.find(item => str(item?.id).toLowerCase() === id.toLowerCase())
      const label = [str(row?.name) || id, str(row?.credits)].filter(Boolean).join(' · ')
      return h('span', { style, title: 'CodeArts · ' + label }, label)
    }
  }

  for (const [name, id, credits] of [
    ['conversation.input.left', 'workbuddy-codearts-credits', true],
    ['conversation.composer.dock', 'workbuddy-codearts-model', false],
  ]) {
    ctx.slots.inject(name, () => ctx.slots.register({ name, id, order: 20 }, composerEntry(credits)))
  }
}

function CodeArtsModule(props) {
  const p = props || {}
  const tab = str(p.tab) || 'overview'
  const onOpenTab = typeof p.onOpenTab === 'function' ? p.onOpenTab : () => {}
  const [snapshot, setSnapshot] = React.useState(null)
  const [loading, setLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [login, setLogin] = React.useState({ phase: 'idle', message: '', url: '', switchUrl: '', mode: 'current', targetKey: '', mismatch: false })
  const [doctor, setDoctor] = React.useState(null)
  const [diagnosticError, setDiagnosticError] = React.useState('')
  const mounted = React.useRef(true)
  const loadGeneration = useRef(0)
  const reading = useRef(false)
  const loginClock = React.useRef({ generation: 0, timer: null, deadline: null })

  const load = React.useCallback(async function (forceCredits) {
    if (!mounted.current) return
    const generation = ++loadGeneration.current
    const current = () => mounted.current && generation === loadGeneration.current
    reading.current = true
    setLoading(true)
    try {
      const data = await codeartsRequest('/status' + (forceCredits ? '?credits=force' : ''))
      if (!current()) return data
      setSnapshot(data)
      setLoadError('')
      return data
    } catch (error) {
      if (current()) setLoadError(errText(error))
      return null
    } finally {
      if (current()) {
        reading.current = false
        setLoading(false)
      }
    }
  }, [])

  React.useEffect(() => {
    mounted.current = true
    void load(false)
    const poll = () => {
      if (reading.current) return
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void load(false)
    }
    const timer = setInterval(poll, 20000)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', poll)
    return () => {
      mounted.current = false
      clearInterval(timer)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', poll)
      if (loginClock.current.timer) clearTimeout(loginClock.current.timer)
      if (loginClock.current.deadline) clearTimeout(loginClock.current.deadline)
      loginClock.current.generation += 1
    }
  }, [load])

  function tell(tone, text) {
    setNotice(text ? { tone: tone || 'info', text } : null)
  }

  function stopLoginTimers() {
    if (loginClock.current.timer) clearTimeout(loginClock.current.timer)
    if (loginClock.current.deadline) clearTimeout(loginClock.current.deadline)
    loginClock.current.timer = null
    loginClock.current.deadline = null
  }

  function cancelLogin() {
    loginClock.current.generation += 1
    stopLoginTimers()
    setLogin({ phase: 'idle', message: '', url: '', switchUrl: '', mode: 'current', targetKey: '', mismatch: false })
    tell('info', '已停止本页的登录状态轮询。尚未完成的授权可在浏览器中关闭。')
  }

  function refreshLogin() {
    const state = str(login.state)
    if (!state) return
    if (loginClock.current.timer) clearTimeout(loginClock.current.timer)
    void pollLogin(state, loginClock.current.generation)
  }

  async function pollLogin(state, generation) {
    if (generation !== loginClock.current.generation || !mounted.current) return
    if (loginClock.current.polling === generation) return
    loginClock.current.polling = generation
    try {
      const data = await codeartsRequest('/login/status?state=' + encodeURIComponent(state))
      if (generation !== loginClock.current.generation || !mounted.current) return
      const phase = str(data.status) || 'pending'
      if (phase === 'pending') {
        const mismatch = data.mismatch === true
        const switchUrl = safeHubLink(data.switchUrl)
        setLogin(previous => Object.assign({}, previous, {
          phase: 'pending',
          message: str(data.message) || (mismatch ? '当前浏览器登录的账号与目标账号不匹配。' : '等待浏览器完成授权。'),
          mismatch,
          switchUrl,
          url: switchUrl || previous.url,
        }))
        loginClock.current.timer = setTimeout(() => { void pollLogin(state, generation) }, 1500)
        return
      }
      stopLoginTimers()
      const outcome = {
        phase: ['done', 'expired'].includes(phase) ? phase : 'failed',
        message: str(data.message) || (phase === 'done' ? '授权完成。' : phase === 'expired' ? '授权已过期，请重新开始。' : '授权失败。'),
        url: safeHubLink(data.authorizeUrl) || '',
        switchUrl: safeHubLink(data.switchUrl) || '',
        mode: str(data.mode) || login.mode,
        targetKey: str(data.targetKey) || login.targetKey,
        mismatch: data.mismatch === true,
      }
      setLogin(outcome)
      if (phase === 'done') {
        tell(data.mismatch === true ? 'warn' : 'ok', outcome.message)
        await load(true)
      }
    } catch (error) {
      if (generation !== loginClock.current.generation || !mounted.current) return
      setLogin(previous => ({ ...previous, message: '正在重试授权状态查询…' }))
      loginClock.current.timer = setTimeout(() => { void pollLogin(state, generation) }, 3000)
    } finally {
      if (loginClock.current.polling === generation) loginClock.current.polling = null
    }
  }

  async function startLogin(mode, targetKey) {
    const selectedMode = mode === 'add' ? 'add' : mode === 'relogin' ? 'relogin' : 'current'
    const target = str(targetKey)
    loginClock.current.generation += 1
    const generation = loginClock.current.generation
    stopLoginTimers()
    setLogin({ phase: 'opening', message: selectedMode === 'add' ? '正在准备另一个华为云账号的授权…' : selectedMode === 'relogin' ? '正在准备目标账号的重新登录…' : '正在准备华为云授权…', url: '', switchUrl: '', mode: selectedMode, targetKey: target, mismatch: false })
    try {
      const body = { mode: selectedMode }
      if (target) body.key = target
      const data = await codeartsRequest('/login', { method: 'POST', body })
      if (generation !== loginClock.current.generation || !mounted.current) return
      const authorizeUrl = safeHubLink(data.authorizeUrl) || safeHubLink(data.url)
      const openUrl = selectedMode === 'add' && data.switchAccount !== true && authorizeUrl
        ? 'https://auth.huaweicloud.com/authui/logout?service=' + encodeURIComponent(authorizeUrl)
        : safeHubLink(data.url) || authorizeUrl
      const state = str(data.state)
      if (!openUrl) throw new Error('无法获取华为云授权链接。')
      try { window.open(openUrl, '_blank', 'noopener,noreferrer') } catch { /* manual link below */ }
      setLogin({
        phase: 'pending', message: selectedMode === 'add' ? '请在新开的授权页使用另一个华为云账号登录。' : selectedMode === 'relogin' ? '请在授权页登录目标账号。' : '请在浏览器中完成华为云授权。',
        url: openUrl, authorizeUrl, switchUrl: '', mode: selectedMode, targetKey: str(data.targetKey) || target,
        mismatch: false, state,
      })
      if (state) {
        loginClock.current.timer = setTimeout(() => { void pollLogin(state, generation) }, 1500)
        loginClock.current.deadline = setTimeout(() => {
          if (generation !== loginClock.current.generation || !mounted.current) return
          loginClock.current.generation += 1
          stopLoginTimers()
          setLogin(previous => Object.assign({}, previous, { phase: 'expired', message: '授权等待超过 10 分钟，请重新发起登录。' }))
        }, 10 * 60 * 1000)
      } else {
        setLogin(previous => Object.assign({}, previous, { message: '授权链接已打开。当前 Host 未提供轮询状态，请完成授权后刷新页面。' }))
      }
    } catch (error) {
      if (generation !== loginClock.current.generation || !mounted.current) return
      setLogin({ phase: 'failed', message: errText(error), url: '', switchUrl: '', mode: selectedMode, targetKey: target, mismatch: false })
    }
  }

  async function perform(label, path, options, refreshCredits) {
    setBusy(label)
    setNotice(null)
    try {
      const data = await codeartsRequest(path, options)
      if (refreshCredits !== false) await load(refreshCredits === true)
      return data
    } catch (error) {
      tell('bad', label + '失败：' + errText(error))
      return null
    } finally {
      setBusy('')
    }
  }

  async function accountAction(action, key, enabled) {
    if (!key && action !== 'claim') return
    const keys = key ? [key] : undefined
    const body = { action }
    if (keys) body.keys = keys
    if (action === 'set-auto-renew') body.enabled = enabled === true
    const label = action === 'renew' ? '续期' : action === 'test' ? '测试账号' : action === 'claim' ? '签到'
      : action === 'set-auto-renew' ? '设置自动续期' : action === 'enable' ? '启用账号'
        : action === 'disable' ? '停用账号' : action
    const data = await perform(label, '/accounts/action', { method: 'POST', body }, true)
    if (data) {
      const results = arr(data.results)
      const failed = results.filter(row => row && row.ok === false)
      const firstError = str(failed[0]?.error || failed[0]?.message)
      if (action === 'claim' && !failed.length) {
        const claimed = results.filter(item => item.state === 'claimed').length
        tell('ok', '本次签到 ' + claimed + ' 个，获得 ' + fmtCredits(data.amount) + ' 积分。')
        return data
      }
      const done = results.length - failed.length
      const message = action === 'set-auto-renew'
        ? (enabled === true ? '已开启所选账号的自动续期。' : '已关闭所选账号的自动续期。')
        : failed.length > 0
        ? label + '完成 ' + done + ' 个，失败 ' + failed.length + ' 个' + (firstError ? '：' + firstError : '')
        : label + '完成' + (results.length ? '，共 ' + results.length + ' 个账号' : '')
      tell(failed.length > 0 ? 'warn' : 'ok', message)
    }
    return data
  }

  async function toggleModel(modelId, enable) {
    const active = codeartsEnabledModels(snapshot)
    const next = enable
      ? (active.includes(modelId) ? active : active.concat([modelId]))
      : active.filter(id => id !== modelId)
    if (next.length === 0) {
      tell('info', '模型推荐至少保留一个。空列表在 CodeArts 中代表全部模型。')
      return
    }
    await saveSelection(next)
  }

  async function saveSelection(enabledModels) {
    const data = await perform('保存模型推荐', '/enabled-models', { method: 'POST', body: { enabledModels } }, false)
    if (data) {
      loadGeneration.current += 1
      reading.current = false
      setLoading(false)
      setSnapshot(previous => ({ ...previous, enabledModels: arr(data.enabledModels) }))
      tell('ok', enabledModels.length ? '模型推荐已更新' : '已恢复推荐全部模型，包含今后新增的模型。')
    }
  }

  async function refreshModels() {
    const data = await perform('重新发现模型', '/refresh-models', { method: 'POST', body: {} }, false)
    if (data) {
      if (data.refreshed === false) tell('warn', '暂时无法获取新目录，继续使用现有的 ' + num(data.count) + ' 个模型。')
      else tell('ok', '模型目录已更新，共发现 ' + num(data.count) + ' 个模型。')
      await load(false)
    }
  }

  async function testModel(modelId) {
    const data = await perform('模型探活', '/test-model', { method: 'POST', body: { model: modelId } }, false)
    if (data) tell('ok', '模型探活完成：' + (str(data.text) || '上游已响应'))
    return data
  }

  async function keeperAction(action) {
    const data = await perform(action === 'start' ? '启动保活' : '停止保活', '/keeper', { method: 'POST', body: { action } }, false)
    if (data) {
      tell(data.ok === true ? 'ok' : 'warn', data.error || (action === 'start' ? '保活启动请求已发送' : '保活已停止'))
      await load(false)
    }
  }

  async function automationRun(id) {
    const data = await perform('执行自动化任务', '/automation/run', { method: 'POST', body: { id } }, false)
    if (data) {
      tell(data.ok === false ? 'warn' : 'ok', str(data.message) || '任务已执行')
      await load(false)
    }
  }

  async function automationToggle(id, enabled) {
    const data = await perform('保存自动化设置', '/automation/toggle', { method: 'POST', body: { id, enabled } }, false)
    if (data) {
      tell('ok', enabled ? '已开启任务' : '已关闭任务')
      await load(false)
    }
  }

  async function saveUpdatePreferences(background, source) {
    const data = await perform('保存更新检查设置', '/update/preferences', {
      method: 'POST', body: { background, source },
    }, false)
    if (data) await load(false)
    return data
  }

  async function runUpdateCheck() {
    const data = await perform('检查更新', '/update/check', { method: 'POST', body: {} }, false)
    if (data) await load(false)
    return data
  }

  async function runDoctor() {
    setBusy('doctor')
    setDiagnosticError('')
    try {
      const data = await codeartsRequest('/doctor')
      setDoctor(data)
      return data
    } catch (error) {
      setDiagnosticError(errText(error))
      return null
    } finally {
      setBusy('')
    }
  }

  const pageProps = {
    snapshot,
    loading,
    busy,
    notice,
    tell,
    load,
    onOpenTab,
    login,
    startLogin,
    cancelLogin,
    refreshLogin,
    accountAction,
    toggleModel,
    keeperAction,
    automationRun,
    automationToggle,
    saveUpdatePreferences,
    runUpdateCheck,
    loadCatalog: refreshModels,
    saveSelection,
    testModel,
    runDoctor,
    doctor,
    diagnosticError,
  }

  let page
  if (tab === 'accounts') page = h(CodeArtsAccountsPage, pageProps)
  else if (tab === 'models') page = h(CodeArtsModelsPage, pageProps)
  else if (tab === 'usage') page = h(CodeArtsUsagePage, pageProps)
  else if (tab === 'automation') page = h(CodeArtsAutomationPage, pageProps)
  else if (tab === 'update') page = h(CodeArtsUpdatePage, pageProps)
  else if (tab === 'diagnostics') page = h(CodeArtsDiagnosticsPage, pageProps)
  else if (tab === 'about') page = h(CodeArtsAboutPage, pageProps)
  else page = h(CodeArtsOverviewPage, pageProps)

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    loadError ? h(Notice, { tone: 'bad' },
      '读取 CodeArts 状态失败：' + loadError,
      h(Btn, { mini: true, onClick: () => load(false) }, '重试')) : null,
    !snapshot && loading ? h(Skeleton, { rows: 4 }) : null,
    !snapshot && !loading && !loadError ? h(Empty, null, 'CodeArts 状态暂不可用。') : null,
    snapshot ? page : null)
}

function CodeArtsLoginPanel(props) {
  const p = props || {}
  const login = obj(p.login)
  const phase = str(login.phase) || 'idle'
  const pending = phase === 'pending' || phase === 'opening'
  const link = str(login.switchUrl) || str(login.url)
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(login.authorizeUrl || link)
      p.tell('ok', '授权链接已复制，可在独立浏览器窗口中打开。')
    } catch {
      p.tell('warn', '请右键复制授权链接。')
    }
  }
  return h(Card, {
    title: '华为云登录',
    side: h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, variant: 'primary', disabled: pending, onClick: () => p.startLogin('current', '') }, '登录当前账号'),
      h(Btn, { mini: true, disabled: pending, onClick: () => p.startLogin('add', '') }, '添加另一个账号')),
  },
    phase !== 'idle' ? h(Notice, { tone: login.mismatch ? 'warn' : phase === 'failed' || phase === 'expired' ? 'bad' : phase === 'done' ? 'ok' : 'info' },
      login.message || '授权状态等待中。') : null,
    login.mismatch ? h(Notice, { tone: 'warn' },
      '浏览器当前账号与目标账号不一致，目标账号没有被覆盖。请通过下方退出后切换的授权入口使用正确账号。') : null,
    pending && !login.switchUrl && link ? h('p', { className: 'wbx-row' },
      h('a', { className: 'wbx-update-link', href: link, target: '_blank', rel: 'noopener noreferrer' }, '打开授权页')) : null,
    pending && login.switchUrl ? h('div', { className: 'wbx-row' },
      h('a', { className: 'wbx-update-link', href: login.switchUrl, target: '_blank', rel: 'noopener noreferrer' }, '改用目标账号登录'),
      h('span', { className: 'wbx-muted' }, '这会先退出当前华为云会话，再回到同一授权流程。')) : null,
    pending ? h('div', { className: 'wbx-row' },
      link && !login.mismatch ? h(Btn, { mini: true, onClick: copyLink }, '复制链接') : null,
      login.state ? h(Btn, { mini: true, onClick: p.refreshLogin }, '检查授权状态') : null,
      h(Btn, { mini: true, variant: 'quiet', onClick: p.cancelLogin }, '停止轮询')) : null,
    phase === 'failed' || phase === 'expired' ? h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, onClick: () => p.startLogin(login.mode || 'current', login.targetKey || '') }, '重新发起')) : null,
    h(CodeArtsTokenForm, { load: p.load, tell: p.tell }),
  )
}

function CodeArtsTokenForm(props) {
  const p = props || {}
  const [open, setOpen] = React.useState(false)
  const [token, setToken] = React.useState('')
  const [accessKeyId, setAccessKeyId] = React.useState('')
  const [secretAccessKey, setSecretAccessKey] = React.useState('')
  const [expiration, setExpiration] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')

  async function submit() {
    setBusy(true)
    setError('')
    try {
      await codeartsRequest('/token', { method: 'POST', body: {
        token, accessKeyId, secretAccessKey, expiration,
      } })
      setToken('')
      setAccessKeyId('')
      setSecretAccessKey('')
      setExpiration('')
      setOpen(false)
      p.tell('ok', '令牌已导入，账号信息已刷新。')
      await p.load(true)
    } catch (requestError) {
      setError(errText(requestError))
    } finally {
      setBusy(false)
    }
  }

  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, variant: 'quiet', selected: open, disabled: busy, onClick: () => {
        setToken('')
        setAccessKeyId('')
        setSecretAccessKey('')
        setExpiration('')
        setError('')
        setOpen(!open)
      } }, open ? '收起令牌导入' : '使用临时令牌导入')),
    open ? h('div', { className: 'wbx-grid' },
      h(Field, { label: '安全令牌', type: 'password', value: token, onChange: setToken, hint: '令牌只在提交时发送给本机 DSH Host。' }),
      h(Field, { label: '临时 accessKeyId', type: 'password', value: accessKeyId, onChange: setAccessKeyId }),
      h(Field, { label: '临时 secretAccessKey', type: 'password', value: secretAccessKey, onChange: setSecretAccessKey }),
      h(Field, { label: '凭证到期时间（可选）', value: expiration, onChange: setExpiration, placeholder: 'ISO 日期时间' }),
      error ? h(Notice, { tone: 'bad' }, error) : null,
      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, variant: 'primary', busy, disabled: !token || !accessKeyId || !secretAccessKey, onClick: submit }, '导入并验证'),
        h('span', { className: 'wbx-muted' }, '令牌导入不包含 refresh token，过期后需要重新登录。')))
      : null)
}

function CodeArtsOverviewPage(props) {
  const p = props || {}
  const status = obj(p.snapshot)
  const summary = obj(status.summary)
  const keeper = obj(status.keeper)
  const usage = obj(status.usage)
  const update = obj(status.update)
  const accounts = arr(status.accounts)
  const hourly = arr(usage.hourly)
  const totals = hourly.map(row => num(obj(row).inputTokens) + num(obj(row).outputTokens))
  const hours = hourly.map(row => str(obj(row).hour))
  const accountPreview = accounts.slice(0, 5)
  const balances = codeartsBalances(accounts)
  const actions = [
    ['accounts', '账号'], ['models', '模型目录'], ['usage', '用量'], ['automation', '自动化'],
  ]
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-stats' },
      h(Stat, { label: '账号', value: num(summary.accounts), sub: '启用 ' + num(summary.enabled) + ' 个' }),
      h(Stat, { label: '积分余额', value: balances.length ? fmtCredits(balances.reduce((sum, value) => sum + value, 0)) : '—', sub: '已读取 ' + balances.length + ' 个账号' }),
      h(Stat, { label: '有效', value: num(summary.active), tone: 'ok', sub: '凭证处于有效状态' }),
      h(Stat, { label: '需要登录', value: num(summary.needsLogin), tone: num(summary.needsLogin) ? 'bad' : 'ok', sub: '凭证或续期链失效' }),
      h(Stat, { label: '可用槽位', value: num(summary.freeSlots) + ' / ' + num(summary.totalSlots), sub: '仅统计启用账号' }),
      h(Stat, { label: '今日请求', value: num(obj(usage.today).requests), sub: '本机 CodeArts 请求' }),
      h(Stat, { label: '今日 Token', value: fmtCompact(num(obj(usage.today).inputTokens) + num(obj(usage.today).outputTokens)) }),
    ),
    h(Card, {
      title: '账号池状态',
      side: h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, busy: p.loading, onClick: () => p.load(true) }, '刷新积分'),
        h(Pill, { tone: keeper.alive ? 'ok' : keeper.enabled ? 'warn' : 'idle' }, keeper.alive ? '保活运行中' : keeper.enabled ? '保活未运行' : '保活已关闭'),
        h(Btn, { mini: true, onClick: () => p.onOpenTab('accounts') }, '管理账号')),
    },
      accounts.length === 0 ? h(Empty, null, '还没有 CodeArts 账号。打开账号页开始登录。')
        : h('div', { className: 'wbx-stack' }, accountPreview.map(account => {
            const row = obj(account)
            const lifecycle = obj(row.lifecycle)
            const credential = obj(lifecycle.credential)
            const chain = obj(lifecycle.refreshChain)
            const term = obj(lifecycle.term)
            return h('div', { className: 'wbx-account-summary', key: str(row.key) },
              h('div', { className: 'wbx-row' },
                h('strong', null, codeartsName(row)),
                h(Pill, { tone: codeartsLifecycleTone(lifecycle.tone) }, lifecycle.stateLabel || '状态未知'),
                h('span', { className: 'wbx-row-end' }),
                h(Chip, null, row.enabled === false ? '已停用' : '启用')),
              h('div', { className: 'wbx-deadlines' },
                codeartsDeadline('访问凭证', credential.expired ? '已过期' : codeartsDuration(credential.msLeft), codeartsFormatDate(credential.expiresAt)),
                codeartsDeadline('续期链（估算）', chain.msLeft === null ? '未签发' : codeartsDuration(chain.msLeft), codeartsFormatDate(chain.expiresAt)),
                codeartsDeadline('权益期限', term.endsAt ? codeartsFormatDate(term.endsAt) : '未提供', term.planName || '上游暂未报告套餐期限')))
          })),
      accounts.length > accountPreview.length ? h('p', { className: 'wbx-muted' }, '另有 ' + (accounts.length - accountPreview.length) + ' 个账号。') : null),
    h(Card, { title: '今日 Token 分布', sub: '按本地小时统计的输入与输出 token 合计' },
      h(BarChart, { values: totals, labels: hours, height: 130, ariaLabel: 'CodeArts 今日每小时 token' })),
    h(Card, { title: '运行状态' },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: '模型目录', v: (str(obj(status.catalog).source) || '未知') + ' · ' + codeartsFormatDate(obj(status.catalog).updatedAt) }),
        h(KV, { k: '最后签到', v: codeartsFormatDate(obj(status.claim).at) }),
        h(KV, { k: '更新检查', v: update.source && obj(update.source).configured ? (update.updateAvailable ? '发现 ' + str(update.latestVersion) : '暂无更新') : '未配置更新源' }),
        h(KV, { k: '最近续期', v: codeartsFormatDate(obj(keeper.lastPass).at) })),
      h('div', { className: 'wbx-row' }, actions.map(item => h(Btn, { key: item[0], mini: true, onClick: () => p.onOpenTab(item[0]) }, '打开' + item[1])))),
  )
}

function CodeArtsAccountsPage(props) {
  const p = props || {}
  const status = obj(p.snapshot)
  const accounts = arr(status.accounts)
  const [search, setSearch] = React.useState('')
  const [group, setGroup] = useState('')
  const [state, setState] = useState('')
  const groups = [...new Set(accounts.map(row => row.group).filter(Boolean))]
  const states = new Map(accounts.filter(row => row.lifecycle?.state).map(row => [row.lifecycle.state, row.lifecycle.stateLabel]))
  const query = search.trim().toLowerCase()
  const visible = accounts.filter(account => {
    const row = obj(account)
    if (group && row.group !== group) return false
    if (state && row.lifecycle?.state !== state) return false
    return !query || [row.label, row.userName, row.userId, row.group, row.note, row.key].some(value => str(value).toLowerCase().includes(query))
  })
  return h('div', { className: 'wbx-stack' },
    h(CodeArtsLoginPanel, {
      login: p.login, startLogin: p.startLogin, cancelLogin: p.cancelLogin, refreshLogin: p.refreshLogin,
      load: p.load, tell: p.tell, busy: p.busy,
    }),
    h(Card, {
      title: '账号池',
      sub: accounts.length + ' 个账号 · 停用账号仍可单独测试、签到与续期',
      side: h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, busy: p.busy === '签到', disabled: !!p.busy || !accounts.some(row => row.tasksEnabled !== false), onClick: () => p.accountAction('claim', '') }, '全部签到'),
        h(Btn, { mini: true, busy: p.loading, onClick: () => p.load(true) }, '刷新积分')),
    },
      h('div', { className: 'wbx-row' },
        h('input', { className: 'wbx-input wbx-search', value: search, placeholder: '搜索账号、分组或备注', 'aria-label': '搜索账号', onChange: event => setSearch(event.target.value) }),
        h('select', { className: 'wbx-select', 'aria-label': '按状态筛选', value: state, onChange: event => setState(event.target.value) },
          h('option', { value: '' }, '全部状态'),
          Array.from(states, ([value, label]) => h('option', { key: value, value }, label || value))),
        h('select', { className: 'wbx-select', 'aria-label': '按分组筛选', value: group, onChange: event => setGroup(event.target.value) },
          h('option', { value: '' }, '全部分组'),
          groups.map(value => h('option', { key: value, value }, value))),
        h('span', { className: 'wbx-row-end' }),
        h(Chip, null, '自动续期关闭 ' + num(obj(status.summary).autoRenewOff))),
      visible.length === 0 ? h(Empty, null, accounts.length ? '没有匹配的账号。' : '登录后，账号会显示在这里。')
        : h('div', { className: 'wbx-stack' }, visible.map(account => h(CodeArtsAccountRow, {
            key: str(obj(account).key),
            account,
            keeper: status.keeper,
            busy: p.busy || ['opening', 'pending'].includes(p.login.phase),
            accountAction: p.accountAction,
            startLogin: p.startLogin,
            load: p.load,
            tell: p.tell,
          })))),
  )
}

function CodeArtsAccountRow(props) {
  const p = props || {}
  const account = obj(p.account)
  const key = str(account.key)
  const lifecycle = obj(account.lifecycle)
  const credential = obj(lifecycle.credential)
  const chain = obj(lifecycle.refreshChain)
  const term = obj(lifecycle.term)
  const renewal = obj(lifecycle.renew)
  const credits = obj(account.credits)
  const creditSummary = obj(credits.credits)
  const total = obj(creditSummary.total)
  const welfare = obj(credits.welfare)
  const [editing, setEditing] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  const [draft, setDraft] = React.useState({})
  const initialFields = useRef({})
  const fields = {
    label: str(account.label), group: str(account.group), note: str(account.note),
    weight: String(num(account.weight) || 1), tasksEnabled: account.tasksEnabled !== false,
    disabledModels: arr(account.disabledModels).join(', '),
  }

  function updateDraft(name, value) {
    setDraft(previous => Object.assign({}, previous, { [name]: value }))
  }

  async function saveMeta() {
    setSaving(true)
    try {
      const body = Object.fromEntries(Object.entries(draft).filter(([field, value]) => value !== initialFields.current[field]))
      if (body.weight !== undefined) {
        body.weight = Number(body.weight)
        if (!Number.isInteger(body.weight) || body.weight < 1 || body.weight > 100) throw new Error('权重需填写 1 到 100 之间的整数。')
      }
      if (body.disabledModels !== undefined) body.disabledModels = body.disabledModels.split(/[\s,，;；]+/).filter(Boolean)
      if (Object.keys(body).length) {
        await codeartsRequest('/accounts?id=' + encodeURIComponent(key), { method: 'PATCH', body })
        p.tell('ok', '账号设置已保存。')
      }
      setEditing(false)
      await p.load(false)
    } catch (error) {
      p.tell('bad', '保存账号信息失败：' + errText(error))
    } finally {
      setSaving(false)
    }
  }

  async function deleteAccount() {
    if (!deleting) {
      setDeleting(true)
      return
    }
    setSaving(true)
    try {
      await codeartsRequest('/accounts?id=' + encodeURIComponent(key), { method: 'DELETE' })
      p.tell('ok', '账号记录已删除。')
      await p.load(false)
    } catch (error) {
      p.tell('bad', '删除账号失败：' + errText(error))
    } finally {
      setSaving(false)
      setDeleting(false)
    }
  }

  const buttonsDisabled = Boolean(p.busy) || saving
  return h(Card, {
    title: codeartsName(account),
    sub: str(account.userName) + (account.userId ? ' · ' + str(account.userId) : ''),
    side: h('div', { className: 'wbx-row' },
      h(Pill, { tone: codeartsLifecycleTone(lifecycle.tone) }, lifecycle.stateLabel || '未知状态'),
      h(Chip, { tone: account.enabled === false ? 'warn' : 'ok' }, account.enabled === false ? '已停用' : '参与调度')),
  },
    h('div', { className: 'wbx-deadlines' },
      codeartsDeadline('访问凭证', credential.expired ? '已过期' : codeartsDuration(credential.msLeft), codeartsFormatDate(credential.expiresAt)),
      codeartsDeadline('续期链（估算）', chain.msLeft === null ? '未签发' : codeartsDuration(chain.msLeft), codeartsFormatDate(chain.expiresAt)),
      codeartsDeadline('权益期限', term.endsAt ? codeartsFormatDate(term.endsAt) : '上游未提供', term.planName || '套餐期限独立于访问凭证'),
      codeartsDeadline('最近续期', renewal.lastAt ? codeartsFormatDate(renewal.lastAt) + (renewal.lastBy === 'keeper' ? ' · 保活' : '') : '尚未续期', renewal.lastError || ''),
      codeartsDeadline('积分余额', total.remain === undefined ? '—' : fmtCredits(total.remain) + ' / ' + fmtCredits(total.total), str(creditSummary.planName)),
      codeartsDeadline('槽位', num(obj(account.slots).free) + ' / ' + num(obj(account.slots).limit) + ' 空闲', obj(account.slots).coolingUntil ? '冷却至 ' + codeartsFormatDate(obj(account.slots).coolingUntil) : ''),
    ),
    renewal.attempts ? h(Notice, { tone: 'warn' }, '连续续期失败 ' + renewal.attempts + ' 次。' + (renewal.nextAt ? '下次重试 ' + codeartsFormatDate(renewal.nextAt) + '。' : '') + (renewal.lastError ? '最近错误：' + renewal.lastError : '')) : null,
    welfare.claimedToday ? h(Chip, { tone: 'ok' }, '今日已签到') : welfare.claimable ? h(Chip, { tone: 'warn' }, '今日可签到 · ' + fmtCredits(welfare.amount) + ' 积分') : null,
    account.note ? h('p', { className: 'wbx-muted' }, account.note) : null,
    editing ? h('div', { className: 'wbx-grid' },
      h(Field, { label: '显示名称', value: draft.label, onChange: value => updateDraft('label', value) }),
      h(Field, { label: '分组', value: draft.group, onChange: value => updateDraft('group', value) }),
      h(Field, { label: '调度权重（1–100）', value: draft.weight, onChange: value => updateDraft('weight', value), type: 'number' }),
      h('label', { className: 'wbx-field' },
        h('span', { className: 'wbx-field-label' }, '禁用模型 ID（逗号或空格分隔）'),
        h('textarea', { className: 'wbx-input', rows: 2, value: draft.disabledModels, onChange: event => updateDraft('disabledModels', event.target.value) })),
      h('label', { className: 'wbx-field' },
        h('span', { className: 'wbx-field-label' }, '备注'),
        h('textarea', { className: 'wbx-input', rows: 2, value: draft.note, onChange: event => updateDraft('note', event.target.value) })),
      h(SwitchLine, { checked: draft.tasksEnabled, onChange: value => updateDraft('tasksEnabled', value) }, '参与每日签到任务'),
      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, variant: 'primary', busy: saving, onClick: saveMeta }, '保存账号设置'),
        h(Btn, { mini: true, variant: 'quiet', disabled: saving, onClick: () => setEditing(false) }, '取消')))
      : null,
    h('div', { className: 'wbx-row' },
      h(SwitchLine, { checked: account.autoRenew !== false, disabled: buttonsDisabled, onChange: value => p.accountAction('set-auto-renew', key, value) }, '自动续期'),
      h(Btn, { mini: true, disabled: buttonsDisabled, onClick: () => p.accountAction(account.enabled === false ? 'enable' : 'disable', key) }, account.enabled === false ? '启用' : '停用'),
      h(Btn, { mini: true, disabled: buttonsDisabled, onClick: () => p.accountAction('test', key) }, '测试'),
      h(Btn, { mini: true, disabled: buttonsDisabled || lifecycle.canRenew === false, title: lifecycle.canRenew === false ? '续期链不可用，请重新登录' : '使用 refresh token 换取新凭证', onClick: () => p.accountAction('renew', key) }, '续期'),
      h(Btn, { mini: true, disabled: buttonsDisabled, onClick: () => p.startLogin('relogin', key) }, '重新登录'),
      h(Btn, { mini: true, disabled: buttonsDisabled || account.tasksEnabled === false, onClick: () => p.accountAction('claim', key) }, '签到'),
      h(Btn, { mini: true, variant: deleting ? 'danger' : 'quiet', busy: saving && deleting, disabled: buttonsDisabled && !deleting, onClick: deleteAccount }, deleting ? '再次点击确认删除' : '删除'),
      h('span', { className: 'wbx-row-end' }),
      h(Btn, { mini: true, variant: 'quiet', disabled: buttonsDisabled, onClick: () => {
        initialFields.current = fields
        setDraft(fields)
        setDeleting(false)
        setEditing(!editing)
      } }, editing ? '收起编辑' : '编辑账号')),
  )
}

function codeartsEnabledModels(status) {
  const enabled = new Set(arr(status.enabledModels).map(id => str(id).toLowerCase()))
  return arr(status.models).map(row => str(row.id)).filter(id => id && (!enabled.size || enabled.has(id.toLowerCase())))
}

function CodeArtsModelsPage(props) {
  const p = props || {}
  const status = obj(p.snapshot)
  const models = arr(status.models)
  const selected = codeartsEnabledModels(status)
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const visible = models.filter(row => [row.name, row.id].some(value => str(value).toLowerCase().includes(query)))
  const enabledCount = models.filter(model => selected.includes(str(obj(model).id))).length
  return h('div', { className: 'wbx-stack' },
    h(Card, {
      title: '模型目录',
      sub: str(obj(status.catalog).source) + ' · ' + models.length + ' 个模型 · 当前推荐 ' + enabledCount + ' 个',
      side: h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, disabled: !!p.busy, busy: p.busy === '重新发现模型', onClick: p.loadCatalog }, '重新发现目录'),
        h(Btn, { mini: true, disabled: !!p.busy || !models.length, onClick: () => p.saveSelection(models.map(row => row.id)) }, '全选当前目录'),
        h(Btn, { mini: true, variant: 'quiet', disabled: !!p.busy, onClick: () => p.saveSelection([]) }, '恢复全部模型')),
    },
      arr(obj(status.catalog).errors).length > 0 ? h(Notice, { tone: 'warn' }, '目录发现有部分失败，现有目录仍可使用。') : null,
      h('input', { type: 'search', className: 'wbx-input wbx-search', value: search, 'aria-label': '查找模型', placeholder: '搜索模型名称或 ID', onChange: event => setSearch(event.target.value) }),
      visible.length === 0 ? h(Empty, null, '当前没有可显示的模型。')
        : h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '推荐'), h('th', null, '模型'), h('th', null, '上下文 / 输出'), h('th', null, '能力'), h('th', null, '来源'), h('th', null, '探活'))),
              h('tbody', null, visible.map(model => {
                const row = obj(model)
                const id = str(row.id)
                const enabled = selected.includes(id)
                const strengths = arr(row.strengths).map(value => typeof value === 'string' ? value : str(obj(value).id)).filter(Boolean)
                const source = arr(row.sources).map(value => typeof value === 'string' ? value : str(obj(value).name) || str(obj(value).id)).filter(Boolean).join(' · ')
                return h('tr', { key: id },
                  h('td', null, h('input', { type: 'checkbox', checked: enabled, disabled: Boolean(p.busy), 'aria-label': '推荐模型 ' + id, onChange: event => p.toggleModel(id, event.target.checked) })),
                  h('td', null,
                    h('strong', null, str(row.name) || id),
                    row.desc ? h('div', { className: 'wbx-muted', style: { whiteSpace: 'normal', maxWidth: '300px' } }, row.desc) : null,
                    h('div', { className: 'wbx-mono' }, id)),
                  h('td', null, num(row.contextWindow).toLocaleString('zh-CN') + ' / ' + num(row.maxTokens).toLocaleString('zh-CN')),
                  h('td', null,
                    row.supportsImages ? h(Chip, { tone: 'accent' }, '图片') : h(Chip, null, '文本'),
                    strengths.length ? h('div', { className: 'wbx-muted' }, '推理：' + strengths.join(' / ')) : null,
                    row.credits ? h('div', { className: 'wbx-muted' }, '倍率：' + str(row.credits)) : null),
                  h('td', null, source || '—'),
                  h('td', null, h(Btn, { mini: true, disabled: Boolean(p.busy), onClick: () => p.testModel(id) }, '测试')))
              }))))),
    h(Card, { title: '目录状态' },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: '来源', v: str(obj(status.catalog).source) || '未知' }),
        h(KV, { k: '更新时间', v: codeartsFormatDate(obj(status.catalog).updatedAt) }),
        h(KV, { k: '下次重试', v: codeartsFormatDate(obj(status.catalog).retryAt) }),
        h(KV, { k: '目录错误', v: arr(obj(status.catalog).errors).length }))),
  )
}

function CodeArtsUsagePage(props) {
  const status = obj(props && props.snapshot)
  const usage = obj(status.usage)
  const today = obj(usage.today)
  const total = obj(usage.total)
  const window30 = obj(usage.window30)
  const hourly = arr(usage.hourly)
  const tokenBars = hourly.map(row => num(obj(row).inputTokens) + num(obj(row).outputTokens))
  const hourLabels = hourly.map(row => str(obj(row).hour))
  const daySeries = arr(usage.daySeries)
  const modelRows = arr(usage.byModel)
  const accountRows = arr(usage.byAccount)
  const accountNames = new Map(arr(status.accounts).map(account => [account.key, codeartsName(account)]))
  const official = safeHubLink(status.links?.officialUsage)
  function usageTable(title, rows, labelKey) {
    return h(Card, { title }, rows.length === 0 ? h(Empty, null, '暂无请求记录。')
      : h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table' },
          h('thead', null, h('tr', null, h('th', null, '名称'), h('th', null, '请求'), h('th', null, '输入'), h('th', null, '输出'), h('th', null, '缓存'))),
          h('tbody', null, rows.map((row, index) => {
            const item = obj(row)
            const id = str(item[labelKey])
            const label = labelKey === 'account' ? accountNames.get(id) || id : id
            return h('tr', { key: id || index },
              h('td', { title: id }, label || '—'),
              h('td', null, fmtInt(item.requests)), h('td', null, fmtCompact(item.inputTokens)),
              h('td', null, fmtCompact(item.outputTokens)), h('td', null, fmtCompact(item.cachedTokens)))
          })))))
  }
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-stats' },
      h(Stat, { label: '今日请求', value: fmtInt(today.requests), tone: 'accent' }),
      h(Stat, { label: '今日输入 token', value: fmtCompact(today.inputTokens) }),
      h(Stat, { label: '今日输出 token', value: fmtCompact(today.outputTokens) }),
      h(Stat, { label: '今日缓存命中率', value: today.cacheHitRate === null ? '—' : fmtPct(today.cacheHitRate) }),
      h(Stat, { label: '累计请求', value: fmtInt(total.requests), sub: '活跃 ' + fmtInt(total.activeDays) + ' 天' }),
      h(Stat, { label: '近 30 天 token', value: fmtCompact(num(window30.inputTokens) + num(window30.outputTokens)) }),
    ),
    h(Card, { title: '今日小时分布', sub: '输入和输出 token 合计' }, h(BarChart, { values: tokenBars, labels: hourLabels, height: 140, ariaLabel: 'CodeArts 今日每小时 token' })),
    h(Card, { title: '近 7 天缓存命中率' },
      daySeries.length === 0 ? h(Empty, null, '暂无每日数据。')
        : h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null, h('th', null, '日期'), h('th', null, '请求'), h('th', null, '输入 token'), h('th', null, '缓存命中率'))),
            h('tbody', null, daySeries.map(row => {
              const item = obj(row)
              return h('tr', { key: str(item.day) }, h('td', null, str(item.day)), h('td', null, fmtInt(item.requests)), h('td', null, fmtCompact(item.inputTokens)), h('td', null, item.cacheHitRate === null ? '—' : fmtPct(item.cacheHitRate)))
            }))))),
    h('div', { className: 'wbx-grid' }, usageTable('按模型', modelRows, 'model'), usageTable('按账号', accountRows, 'account')),
    official ? h('a', { className: 'wbx-update-link', href: official, target: '_blank', rel: 'noopener noreferrer' }, '华为云官方用量页') : null,
    h('p', { className: 'wbx-muted' }, '本机 CodeArts 请求记录保留 ' + fmtInt(usage.retentionDays) + ' 天。'),
  )
}

function CodeArtsAutomationPage(props) {
  const p = props || {}
  const status = obj(p.snapshot)
  const automation = obj(status.automation)
  const jobs = arr(automation.jobs)
  const keeper = obj(status.keeper)
  const lastPass = obj(keeper.lastPass)
  return h('div', { className: 'wbx-stack' },
    h(Card, {
      title: '凭证续期保活',
      sub: '独立进程轮换短期凭证；停止保活不会删除账号。',
      side: h('div', { className: 'wbx-row' },
        h(Pill, { tone: keeper.alive ? 'ok' : keeper.enabled ? 'warn' : 'idle' }, keeper.alive ? '运行中' : keeper.enabled ? '未运行' : '已关闭'),
        h(Btn, { mini: true, variant: keeper.enabled ? 'danger' : 'primary', busy: p.busy === (keeper.enabled ? '停止保活' : '启动保活'), onClick: () => p.keeperAction(keeper.enabled ? 'stop' : 'start') }, keeper.enabled ? '停止保活' : '启动保活')),
    },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: 'PID', v: keeper.pid || '—' }),
        h(KV, { k: '最近心跳', v: codeartsFormatDate(keeper.heartbeatAt) }),
        h(KV, { k: '最近一轮', v: codeartsFormatDate(lastPass.at) }),
        h(KV, { k: '检查 / 续期 / 跳过', v: fmtInt(lastPass.checked) + ' / ' + fmtInt(lastPass.renewed) + ' / ' + fmtInt(lastPass.skipped) })),
      keeper.reason ? h(Notice, { tone: 'warn' }, str(keeper.reason)) : null),
    h(Card, { title: '定时作业', sub: jobs.length + ' 个作业 · 操作由按钮明确触发' },
      jobs.length === 0 ? h(Empty, null, '当前 Host 未返回自动化任务。')
        : h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null, h('th', null, '任务'), h('th', null, '周期'), h('th', null, '状态'), h('th', null, '上次执行'), h('th', null, '下次执行'), h('th', null, '操作'))),
            h('tbody', null, jobs.map(job => {
              const row = obj(job)
              return h('tr', { key: str(row.id) },
                h('td', null, h('strong', null, str(row.label)), h('div', { className: 'wbx-muted', style: { whiteSpace: 'normal', maxWidth: '300px' } }, str(row.description))),
                h('td', null, str(row.schedule) || '—'),
                h('td', null, h(Chip, { tone: row.running ? 'accent' : row.enabled ? 'ok' : 'warn' }, row.running ? '执行中' : row.enabled ? '已开启' : '已关闭')),
                h('td', null, codeartsFormatDate(row.lastRunAt), row.lastMessage ? h('div', { className: 'wbx-muted' }, row.lastMessage) : null),
                h('td', null, codeartsFormatDate(row.nextRunAt)),
                h('td', null, h('div', { className: 'wbx-row' },
                  row.toggle ? h(SwitchLine, { checked: row.enabled === true, disabled: Boolean(p.busy), onChange: value => p.automationToggle(row.id, value) }, '启用') : null,
                  h(Btn, { mini: true, disabled: Boolean(p.busy) || row.running === true, onClick: () => p.automationRun(row.id) }, '立即执行'))))
            }))))),
    h(Card, { title: '最近一次签到' },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: '时间', v: codeartsFormatDate(obj(status.claim).at) }),
        h(KV, { k: '自动签到', v: obj(status.claim).autoClaim ? '已开启' : '已关闭' }),
        h(KV, { k: '最近结果', v: arr(obj(status.claim).results).length + ' 条' }))),
  )
}

function CodeArtsUpdatePage(props) {
  const p = props || {}
  const update = obj(obj(p.snapshot).update)
  const source = obj(update.source)
  const [draft, setDraft] = React.useState(null)
  React.useEffect(() => {
    if (draft !== null) return
    setDraft({ type: str(source.type) || 'none', value: str(source.value), background: update.background === true })
  }, [source.type, source.value, update.background, draft])
  const value = draft || { type: 'none', value: '', background: false }
  async function checkNow() {
    const data = await p.runUpdateCheck()
    if (data) p.tell(data.update && data.update.lastError ? 'warn' : 'ok', data.update && data.update.lastError ? '检查失败：' + data.update.lastError : '更新检查完成。')
  }
  async function save() {
    const result = await p.saveUpdatePreferences(value.background, { type: value.type, value: value.value })
    if (result) setDraft(null)
  }
  const url = safeHubLink(update.releaseUrl)
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-page-head' },
      h('div', { className: 'wbx-page-head-text' },
        h('h2', { className: 'wbx-page-title' }, 'CodeArts 更新'),
        h('p', { className: 'wbx-page-sub' }, '这里只检查 CodeArts 运行时的版本与更新策略，不会替换汇流中枢插件文件。插件本体的更新请在顶部「插件更新」中统一处理。')),
      h('span', { className: 'wbx-page-hint' }, '仅作用于 CodeArts 运行时')),
    h(Card, {
      title: '版本检查',
      sub: source.configured ? str(source.label) || (source.type + ' · ' + source.value) : '未配置更新源',
      side: h(Btn, { mini: true, variant: 'primary', busy: p.busy === '检查更新', disabled: !source.configured, onClick: checkNow }, '立即检查'),
    },
      h('div', { className: 'wbx-grid' },
        h(Stat, { label: '当前版本', value: str(update.currentVersion) || '—' }),
        h(Stat, { label: '最新版本', value: str(update.latestVersion) || '—', tone: update.updateAvailable ? 'warn' : 'ok' }),
        h(KV, { k: '上次检查', v: codeartsFormatDate(update.lastAttempt) }),
        h(KV, { k: '上次成功', v: codeartsFormatDate(update.lastSuccess) }),
        h(KV, { k: '下次检查', v: codeartsFormatDate(update.nextDueAt) })),
      update.lastError ? h(Notice, { tone: 'warn' }, str(update.lastError)) : null,
      update.updateAvailable ? h(Notice, { tone: 'info' }, '发现新版本 ' + str(update.latestVersion)) : null,
      update.notes ? h('pre', { className: 'wbx-update-notes' }, str(update.notes)) : null,
      url ? h('a', { className: 'wbx-update-link', href: url, target: '_blank', rel: 'noreferrer' }, '打开发布页 ↗') : null),
    h(Card, { title: '更新源与后台策略', sub: '仅检查公开发布信息，不会自动安装或替换插件文件。' },
      h('div', { className: 'wbx-grid' },
        h(SelectField, { label: '来源类型', value: value.type, options: CODEARTS_UPDATE_TYPES, onChange: type => setDraft(Object.assign({}, value, { type })) }),
        h(Field, { label: '来源地址', value: value.value, disabled: value.type === 'none', placeholder: value.type === 'github' ? 'owner/repo' : value.type === 'npm' ? 'npm 包名' : value.type === 'file' ? '本地 .json 路径' : 'https://…json', onChange: text => setDraft(Object.assign({}, value, { value: text })) })),
      h(SwitchLine, { checked: value.background, onChange: background => setDraft(Object.assign({}, value, { background })) }, '开启每日后台检查'),
      h('div', { className: 'wbx-row' }, h(Btn, { mini: true, variant: 'primary', busy: p.busy === '保存更新检查设置', onClick: save }, '保存设置'), h('span', { className: 'wbx-muted' }, '保存来源或后台检查开关时才会写入配置。'))),
    h(Card, { title: '检查策略' }, h('div', { className: 'wbx-grid' },
      h(KV, { k: '周期', v: num(obj(update.policy).intervalHours) + ' 小时' }),
      h(KV, { k: '启动预算', v: num(obj(update.policy).startupBudget) + ' 次 / 小时' }),
      h(KV, { k: '超时', v: num(obj(update.policy).timeoutSeconds) + ' 秒' }))),
  )
}

function CodeArtsDiagnosticsPage(props) {
  const p = props || {}
  const status = obj(p.snapshot)
  const failures = arr(status.failures)
  const doctor = obj(p.doctor)
  const checks = arr(doctor.checks)
  const models = arr(status.models)
  const [modelId, setModelId] = React.useState('')
  const selectedModel = modelId || str(obj(models[0]).id)
  return h('div', { className: 'wbx-stack' },
    h(Card, {
      title: '本机诊断',
      sub: '诊断会主动检查本机目录与已注册 provider。',
      side: h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, variant: 'primary', busy: p.busy === 'doctor', onClick: () => p.runDoctor() }, '运行诊断'),
        h(Btn, { mini: true, onClick: () => p.load(false) }, '刷新状态')),
    },
      p.diagnosticError ? h(Notice, { tone: 'bad' }, p.diagnosticError) : null,
      checks.length === 0 ? h(Empty, null, '点击「运行诊断」读取检查结果。')
        : h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null, h('th', null, '检查项'), h('th', null, '状态'), h('th', null, '详情'))),
            h('tbody', null, checks.map((check, index) => {
              const row = obj(check)
              const tone = row.status === 'ok' ? 'ok' : row.status === 'fail' ? 'bad' : 'warn'
              return h('tr', { key: str(row.name) || index }, h('td', null, str(row.name)), h('td', null, h(Chip, { tone }, str(row.status))), h('td', null, str(row.detail)))
            }))))),
    h(Card, { title: '当前模型探活', sub: '仅在点击后发送最小测试请求。' },
      h('div', { className: 'wbx-row' },
        h('select', { className: 'wbx-select', value: selectedModel, onChange: event => setModelId(event.target.value) }, models.map(row => h('option', { key: str(obj(row).id), value: str(obj(row).id) }, str(obj(row).name) || str(obj(row).id)))),
        h(Btn, { mini: true, disabled: !selectedModel, onClick: () => p.testModel(selectedModel) }, '测试模型'))),
    h(Card, { title: '最近请求失败', sub: '保留最近 8 条上游失败原因' },
      failures.length === 0 ? h(Empty, null, '本次运行还没有记录到失败请求。')
        : h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null, h('th', null, '时间'), h('th', null, '模型'), h('th', null, '代码'), h('th', null, 'HTTP'), h('th', null, '原因'))),
            h('tbody', null, failures.map((failure, index) => {
              const row = obj(failure)
              return h('tr', { key: index }, h('td', null, codeartsFormatDate(row.at)), h('td', null, str(row.model)), h('td', null, str(row.code)), h('td', null, row.status || '—'), h('td', null, str(row.message)))
            }))))),
    h(Card, { title: '保活进程状态' },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: '状态', v: obj(status.keeper).alive ? '运行中' : obj(status.keeper).enabled ? '未运行' : '已关闭' }),
        h(KV, { k: 'PID', v: obj(status.keeper).pid || '—' }),
        h(KV, { k: '日志', v: str(obj(status.keeper).logPath) || '—' }),
        h(KV, { k: '心跳', v: codeartsFormatDate(obj(status.keeper).heartbeatAt) }))),
  )
}

function CodeArtsAboutPage(props) {
  const status = obj(props && props.snapshot)
  const plugin = obj(status.plugin)
  const dirs = obj(status.dirs)
  return h('div', { className: 'wbx-stack' },
    h(Card, { title: 'CodeArts 账号中枢', sub: '华为云 CodeArts 账号池、模型路由与本机用量。' },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: 'Provider ID', v: str(obj(status.provider).id) || 'codeart' }),
        h(KV, { k: '插件 ID', v: str(plugin.id) || 'dsh-confluence-hub' }),
        h(KV, { k: '版本', v: str(plugin.version) || '—' }),
        h(KV, { k: 'API 前缀', v: CODEARTS_API }),
        h(KV, { k: '账号文件', v: str(dirs.accounts) || '—' }),
        h(KV, { k: '用量账本', v: str(dirs.usage) || '—' }),
        h(KV, { k: '更新记录', v: str(dirs.updateState) || '—' }))),
    h(Card, { title: '功能范围' },
      h('p', { className: 'wbx-muted' }, '支持浏览器 OAuth、指定账号重新登录、多账号轮转、凭证续期、模型发现、推理档位、图片与工具调用、账号签到、用量账本、自动化任务和诊断。'),
      h('p', { className: 'wbx-muted' }, '凭证保存在本机 DSH 主目录。访问凭证、refresh token 链和套餐权益有各自的期限。refresh token 的寿命来自上游估算，过期或撤销后需要重新登录。')),
  )
}
