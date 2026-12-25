// ---------------------------------------------------------------------------
// Panel shell — header, tab strip, and the connect gate that stands in for the
// modules until the gateway answers with a panel session.
// ---------------------------------------------------------------------------

const HUB_TITLE = '汇流中枢'
const WORKBUDDY_TABS = [
  { id: 'overview', label: '总览' },
  { id: 'gateway', label: '网关' },
  { id: 'accounts', label: '账号' },
  { id: 'usage', label: '用量' },
  { id: 'automation', label: '自动化' },
  { id: 'settings', label: '设置' },
  { id: 'logs', label: '日志' },
  { id: 'update', label: '更新' },
]

const HUB_SERVICES = {
  workbuddy: { label: 'WorkBuddy', tabs: WORKBUDDY_TABS },
  codearts: {
    label: 'CodeArts',
    tabs: [
      { id: 'overview', label: '总览' },
      { id: 'accounts', label: '账号' },
      { id: 'models', label: '模型' },
      { id: 'usage', label: '用量' },
      { id: 'automation', label: '自动化' },
      { id: 'update', label: '更新' },
      { id: 'diagnostics', label: '诊断' },
      { id: 'about', label: '关于' },
    ],
  },
  codex: { label: 'Codex / ChatGPT', tabs: [{ id: 'clients', label: '本机客户端' }] },
  claude: { label: 'Claude', tabs: [{ id: 'clients', label: '本机客户端' }] },
  api: { label: 'API 账号', tabs: [{ id: 'clients', label: '账号' }] },
  github: { label: 'GitHub · EAC', tabs: [{ id: 'github', label: 'GitHub 授权' }] },
}

for (const channel of CHANNEL_ACCOUNT_PROVIDERS) {
  HUB_SERVICES[channel.id] = { label: channel.name, channel, tabs: channelTabs(channel) }
}

function ChannelPicker({ source, onSelect, directory }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const toggle = useRef(null)
  const current = useRef(null)
  const counts = id => num(directory.data?.[id]?.accounts?.total)
  const connected = CHANNEL_ACCOUNT_PROVIDERS.map(channel => channel.id).filter(id => counts(id) > 0)
  const shortcuts = ['workbuddy', 'codearts', ...connected.slice(0, 3)]
  if (!shortcuts.includes(source)) {
    if (shortcuts.length === 5) shortcuts.pop()
    shortcuts.push(source)
  }
  const others = Object.keys(HUB_SERVICES).filter(id => !shortcuts.includes(id))
  others.sort((a, b) => counts(b) - counts(a))

  useEffect(() => {
    current.current?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }, [source])
  useEffect(() => {
    if (!open) return
    const dismiss = event => {
      if (!box.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])
  function pick(id) {
    if (open) toggle.current?.focus()
    setOpen(false)
    onSelect(id)
  }
  function option(id, shortcut) {
    const service = HUB_SERVICES[id]
    return h('button', {
      key: id, type: 'button', className: shortcut ? 'wbx-source' : 'wbx-channel-option',
      ref: source === id ? current : null, 'data-source': id, 'aria-pressed': source === id,
      onClick: () => pick(id),
    }, service.label, !shortcut && counts(id) ? h(Chip, { tone: 'ok' }, counts(id) + ' 个账号') : null)
  }
  return h('div', { className: 'wbx-picker', ref: box, role: 'group', 'aria-label': '切换渠道',
    onKeyDown: event => {
      if (event.key === 'Escape' && open) { setOpen(false); toggle.current?.focus() }
    } },
    h('div', { className: 'wbx-sources' }, shortcuts.map(id => option(id, true))),
    h('button', { type: 'button', ref: toggle, className: 'wbx-more', 'aria-expanded': open,
      onClick: () => {
        if (!open) void directory.reload()
        setOpen(!open)
      } }, '更多渠道', h('span', { 'aria-hidden': true })),
    open ? h('div', { className: 'wbx-channel-options', role: 'group', 'aria-label': '更多渠道' },
      others.map(id => option(id, false))) : null)
}

function navigateHubTabs(event) {
  const { key, currentTarget } = event
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return
  const tabs = Array.from(currentTarget.querySelectorAll('[role="tab"]:enabled'))
  const current = tabs.indexOf(event.target)
  if (current === -1) return
  event.preventDefault()
  let next = (current + (key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length
  if (key === 'Home') next = 0
  if (key === 'End') next = tabs.length - 1
  tabs[next].focus()
  tabs[next].click()
}

/** Shown while the gateway is unreachable or the panel password is wrong. */
function ConnectGate(props) {
  const p = props || {}
  const [password, setPassword] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')

  const status = obj(p.status)
  const gateway = obj(status.gateway)
  const config = obj(status.config)

  async function submit() {
    setBusy(true)
    setError('')
    try {
      const { data } = await postJson('/login', password ? { password } : {})
      if (data.ok !== true) throw new Error(str(data.error) || '登录失败')
      setPassword('')
      if (p.onConnected) await p.onConnected()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return h('div', { className: 'wbx-stack', style: { maxWidth: '620px' } },
    h(Card, { title: gateway.reachable ? '需要登录网关面板' : '网关未连接' },
      h(Notice, { tone: 'info' },
        gateway.reachable
          ? `已连上 ${str(config.baseUrl) || '网关'}，但还需要面板密码才能读取账号、用量和设置。`
          : `无法连接 ${str(config.baseUrl) || '网关'}。请先启动 workbuddy2api-hub 网关进程，或修改下面的地址。`),
      str(gateway.error) ? h(Notice, { tone: 'bad' }, str(gateway.error)) : null,
      error ? h(Notice, { tone: 'bad' }, error) : null,
      gateway.reachable
        ? h('div', { className: 'wbx-row' },
            h('input', {
              className: 'wbx-input',
              type: 'password',
              placeholder: '面板密码',
              value: password,
              style: { maxWidth: '260px' },
              onChange: event => setPassword(event.target.value),
              onKeyDown: event => { if (event.key === 'Enter' && !busy) void submit() },
            }),
            h(Btn, { variant: 'primary', mini: true, busy, onClick: submit }, '登录'),
          )
        : null,
      h('p', { className: 'wbx-muted' },
        '密码只发给本机 DSH Host 用于换取网关会话令牌，不会保存在页面里。你也可以在「设置 → 插件连接」里预先保存地址与密码。'),
    ),
  )
}

/** Resolve the host's active surface colour to 'light' or 'dark'. */
function detectTheme() {
  try {
    const computed = window.getComputedStyle(document.documentElement)
    const raw = String(computed.getPropertyValue('--dsw-alias-bg-base') || '').trim()
    let rgb = null
    const fn = raw.match(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i)
    if (fn) rgb = [Number(fn[1]), Number(fn[2]), Number(fn[3])]
    if (!rgb) {
      const hex = raw.replace('#', '')
      if (/^[0-9a-f]{6}$/i.test(hex)) {
        rgb = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]
      }
    }
    if (rgb) {
      const luminance = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255
      return luminance < 0.42 ? 'dark' : 'light'
    }
  } catch {
    /* fall through to the media query */
  }
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function HubPanel({ ctx }) {
  const [source, setSource] = React.useState('workbuddy')
  const githubAttempt = useRef(null)
  const channelAttempts = useRef(new Map())
  const directory = useChannelDirectory(ctx)
  const [selectedTabs, setSelectedTabs] = React.useState({})
  const service = HUB_SERVICES[source]
  const tab = selectedTabs[source] || service.tabs[0].id
  const setTab = id => setSelectedTabs(previous => ({ ...previous, [source]: id }))
  const isWorkBuddy = source === 'workbuddy'
  const pluginSu = useSelfUpdate()
  const pluginSuStatus = obj(pluginSu.status)
  const pluginSuAvailable = pluginSuStatus.updateAvailable === true
  const pluginSuActive = selfUpdateIsJobActive(pluginSuStatus)
  const pluginSuVersion = str(pluginSuStatus.latestVersion || obj(pluginSuStatus.lastCheck).latestVersion)
  const [theme, setTheme] = React.useState(() => detectTheme())
  const [configVersion, setConfigVersion] = React.useState(0)
  /** '' means "follow the gateway's default exit". Shared with 网关. */
  const [realmView, setRealmView] = React.useState('')

  const status = useLoader(fetchStatus, [configVersion], 20000, isWorkBuddy)
  const bodyRef = React.useRef(null)
  React.useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [source, tab])

  // Follow the host theme: a token change (theme switch) or an OS scheme change
  // must re-resolve, otherwise a dark GUI would keep the light palette.
  React.useEffect(() => {
    const sync = () => setTheme(detectTheme())
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'] })
    const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
    if (media && media.addEventListener) media.addEventListener('change', sync)
    return () => {
      observer.disconnect()
      if (media && media.removeEventListener) media.removeEventListener('change', sync)
    }
  }, [])

  const statusData = obj(status.data)
  const gateway = obj(statusData.gateway)
  const health = obj(gateway.health)
  const config = obj(statusData.config)
  const pollSeconds = num(config.pollSeconds) || 15
  /** Discovery is the plugin's own route, so it rides along in `/status`. */
  const update = obj(statusData.update)
  const updatePending = update.updateAvailable === true
    ? str(update.latestVersion)
    : ''

  const ready = gateway.reachable === true && gateway.authenticated === true

  const shared = {
    pollSeconds,
    onConfigChange: () => setConfigVersion(v => v + 1),
    // Cross-tab jumps (e.g. 自动化 → 更新) go through the shell that owns the tab
    // state, instead of a module guessing at another module's URL or scroll anchor.
    onOpenTab: id => setTab(id),
    // The realm currently in view is ONE value shared by 总览 and 网关: choosing a
    // realm card on the overview is what decides which catalog the gateway page
    // shows, so the two can never disagree.
    realmView,
    setRealmView,
    // Modules that use a route added in a newer gateway need the running version to
    // decide whether to offer the feature at all, rather than failing on click.
    gatewayVersion: str(gateway.version),
  }

  let body
  // 设置 stays reachable while the gateway is offline or logged out: it owns the
  // gateway URL, the launch directory and the password, which are exactly the
  // things a user needs in order to fix an unreachable gateway.
  if (source === 'codearts') {
    body = h(CodeArtsModule, { tab, onOpenTab: setTab })
  } else if (tab === 'clients') {
    body = h(SubscriptionClients, { key: source, provider: source, title: service.label })
  } else if (source === 'github') {
    body = h(GitHubAccess, { attempt: githubAttempt })
  } else if (service.channel) {
    if (!directory.transport) body = h(Empty, null, '等待 DSH 渠道服务连接…')
    else body = h(ChannelWorkspace, {
      key: source, channel: service.channel, tab, directory,
      attempts: channelAttempts, onOpenTab: setTab,
    })
  } else if (tab === 'settings') {
    body = h(SettingsModule, shared)
  } else if (tab === 'update') {
    // 更新 also stays reachable without a panel session: release discovery is the
    // plugin's own route, and "the gateway is down, is there a newer build that
    // fixes it?" is a question the user asks precisely then.
    body = h(UpdatesModule, shared)
  } else if (status.loading && !status.data) {
    body = h(Skeleton, null)
  } else if (!ready) {
    body = h(ConnectGate, { status: statusData, onConnected: status.reload })
  } else if (tab === 'overview') {
    body = h(OverviewModule, { ...shared, config })
  } else if (tab === 'gateway') {
    body = h(GatewayModule, shared)
  } else if (tab === 'accounts') {
    body = h(AccountsModule, shared)
  } else if (tab === 'usage') {
    body = h(UsageModule, shared)
  } else if (tab === 'automation') {
    body = h(AutomationModule, shared)
  } else {
    body = h(LogsModule, shared)
  }

  const realmText = str(health.realm) ? `出口 ${str(health.realm)}` : ''
  const accountText = health.accounts !== undefined ? `${fmtInt(health.accounts_ready)}/${fmtInt(health.accounts)} 账号就绪` : ''

  return h('div', { className: 'wbx-page', 'data-wbx-theme': theme },
    h(Style, null),
    h('div', { className: 'wbx-head' },
      h('div', { className: 'wbx-brand' },
        h('div', { className: 'wbx-head-mark' }, h(HubMark, { size: 24 })),
        h('h1', { className: 'wbx-head-title' }, HUB_TITLE)),
      h(ChannelPicker, { source, onSelect: setSource, directory }),
      isWorkBuddy ? h('div', { className: 'wbx-head-side' },
        status.loading && !status.data
          ? h(Pill, { tone: 'idle' }, '连接中')
          : h(Pill, { tone: gateway.reachable ? (gateway.authenticated ? 'ok' : 'warn') : 'bad' },
              gateway.reachable ? (gateway.authenticated ? '在线' : '未登录') : '离线'),
        realmText ? h(Chip, null, realmText) : null,
        accountText ? h(Chip, null, accountText) : null,
        // A release the user may want is worth one chip in the header; the 更新 tab
        // carries the detail. Clicking it opens that tab rather than doing anything.
        updatePending
          ? h('button', {
              type: 'button',
              className: 'wbx-chip-btn',
              title: `有新版本 ${updatePending}：打开「更新」页查看发布说明并安装`,
              // A trailing arrow + the word 查看 make it read as a jump, not as a
              // status the user is supposed to interpret.
              onClick: () => setTab('update'),
            }, `可更新 ${updatePending} →`)
          : null,
        h(Btn, { mini: true, variant: 'quiet', busy: status.loading, onClick: () => status.reload() }, '刷新'),
      ) : null,
      // Plugin self-update reminder is shown on EVERY service tab, not just WorkBuddy.
      pluginSuAvailable || pluginSuActive
        ? h('button', {
            type: 'button',
            className: 'wbx-chip-btn',
            style: { marginLeft: isWorkBuddy ? 0 : 'auto' },
            title: pluginSuActive ? '汇流中枢插件正在更新中' : '汇流中枢插件有新版本 ' + pluginSuVersion + '，点击前往更新',
            onClick: () => {
              if (!isWorkBuddy) setSource('workbuddy')
              setTab('update')
              setTimeout(() => {
                try {
                  const el = document.querySelector('[data-self-update-card]')
                  if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
                } catch { /* optional scroll */ }
              }, 120)
            },
          }, pluginSuActive ? '插件更新中…' : '插件可更新 ' + (pluginSuVersion || '') + ' →')
        : null,
    ),
    h('div', { key: source, className: 'wbx-tabs', role: 'tablist', 'aria-label': service.label, onKeyDown: navigateHubTabs },
      service.tabs.map(item => h('button', {
        key: item.id,
        type: 'button',
        role: 'tab',
        tabIndex: tab === item.id ? 0 : -1,
        className: 'wbx-tab',
        'data-active': tab === item.id ? 'true' : 'false',
        'aria-selected': tab === item.id ? 'true' : 'false',
        disabled: isWorkBuddy && !ready && item.id !== tab && item.id !== 'settings' && item.id !== 'overview' && item.id !== 'update',
        onClick: () => setTab(item.id),
      },
        item.label,
        item.id === 'update' && pluginSuAvailable
          ? h('span', { title: '插件本体有新版本可更新', style: { width: 6, height: 6, borderRadius: '50%', background: 'var(--wbx-warn)' } })
          : null))),
    h('div', { className: 'wbx-body', ref: bodyRef, role: 'tabpanel', 'aria-label': service.tabs.find(item => item.id === tab)?.label }, body),
  )
}

// ---------------------------------------------------------------------------
// Sidebar entry icon — drawn with currentColor so it follows the host theme.
// Three streams converge around the open centre of the mark.
// ---------------------------------------------------------------------------
function HubMark(props) {
  const size = num(props && props.size) || 18
  return h('svg', {
    className: 'wbx-icon',
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    'aria-hidden': true,
    focusable: false,
  },
    [0, 120, 240].map((angle, index) => h('path', {
      key: angle,
      transform: 'rotate(' + angle + ' 12 12)',
      d: 'M16.4 2.6C10.7 2.2 6.8 5.6 7.9 11.4C8.1 8.8 10.5 7 13.6 7C16.4 7 18.1 5.1 17.7 3.8Q17.5 2.8 16.4 2.6Z',
      fill: 'currentColor', opacity: [1, 0.85, 0.7][index],
    })),
    h('circle', { cx: 12, cy: 12, r: 2.15, fill: 'currentColor' }),
  )
}

/** The rail button. `props.label` is supplied by the sidebar; we keep the glyph. */
function SidebarEntry(props) {
  const p = props || {}
  const su = useSelfUpdate()
  const st = obj(su.status)
  const hasUpdate = st.updateAvailable === true || selfUpdateIsJobActive(st)
  return h('span', {
    title: hasUpdate ? (HUB_TITLE + ' · 插件有新版本可更新') : (p.label || HUB_TITLE),
    style: { position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%' },
  },
    h(HubMark, { size: num(p.size) || 18 }),
    hasUpdate ? h('span', {
      'aria-hidden': true,
      style: {
        position: 'absolute',
        top: 1,
        right: 2,
        width: 7,
        height: 7,
        borderRadius: '50%',
        background: st.updateAvailable === true ? 'var(--dsw-alias-state-warn-primary, #d97706)' : 'var(--dsw-alias-state-business-primary, #4f46e5)',
        boxShadow: '0 0 0 2px var(--dsw-alias-bg-base, #ffffff)',
      },
    }) : null)
}

// ---------------------------------------------------------------------------
// registration
// ---------------------------------------------------------------------------
const PLUGIN_ID = 'dsh-confluence-hub'

return {
  name: PLUGIN_ID,
  inject: ['slots'],
  apply(ctx) {
    // One rail icon whose id also addresses the central panel below.
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
      { name: 'sidebar.panellist', id: PLUGIN_ID, order: 28, label: HUB_TITLE },
      SidebarEntry,
    ))
    ctx.slots.inject('main', () => ctx.slots.register(
      { name: 'main', key: PLUGIN_ID },
      () => h(HubPanel, { ctx }),
    ))
    registerCodeArtsComposer(ctx)
    registerSelfUpdateSlots(ctx)
  },
}
