// ---------------------------------------------------------------------------
// Panel shell — header, tab strip, and the connect gate that stands in for the
// modules until the gateway answers with a panel session.
// ---------------------------------------------------------------------------

const TABS = [
  { id: 'overview', label: '总览' },
  { id: 'gateway', label: '网关' },
  { id: 'accounts', label: '账号' },
  { id: 'usage', label: '用量' },
  { id: 'automation', label: '自动化' },
  { id: 'settings', label: '设置' },
  { id: 'logs', label: '日志' },
  { id: 'update', label: '更新' },
]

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

function HubPanel(props) {
  const p = props || {}
  const [tab, setTab] = React.useState('overview')
  const [theme, setTheme] = React.useState(() => detectTheme())
  const [configVersion, setConfigVersion] = React.useState(0)
  /** '' means "follow the gateway's default exit". Shared with 网关. */
  const [realmView, setRealmView] = React.useState('')

  const status = useLoader(fetchStatus, [configVersion], 20000)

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
  if (tab === 'settings') {
    body = h(SettingsModule, shared)
  } else if (tab === 'update') {
    // 更新 also stays reachable without a panel session: release discovery is the
    // plugin's own route, and "the gateway is down, is there a newer build that
    // fixes it?" is a question the user asks precisely then.
    body = h(UpdatesModule, shared)
  } else if (!ready) {
    body = h(ConnectGate, { status: statusData, onConnected: () => { void status.reload(); setConfigVersion(v => v + 1) } })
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
      h('div', { className: 'wbx-head-mark' }, h(HubMark, { size: 20 })),
      h('div', { className: 'wbx-head-text' },
        h('h1', { className: 'wbx-head-title' }, 'WorkBuddy 中枢'),
        h('p', { className: 'wbx-head-sub' },
          '本机 workbuddy2api-hub 网关的控制台：总览、网关、账号、用量、自动化、设置与日志。'),
      ),
      h('div', { className: 'wbx-head-side' },
        h(Pill, { tone: gateway.reachable ? (gateway.authenticated ? 'ok' : 'warn') : 'bad' },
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
      ),
    ),
    h('div', { className: 'wbx-tabs', role: 'tablist' },
      TABS.map(item => h('button', {
        key: item.id,
        type: 'button',
        role: 'tab',
        className: 'wbx-tab',
        'data-active': tab === item.id ? 'true' : 'false',
        'aria-selected': tab === item.id ? 'true' : 'false',
        disabled: !ready && item.id !== 'settings' && item.id !== 'overview' && item.id !== 'update',
        onClick: () => setTab(item.id),
      }, item.label))),
    h('div', { className: 'wbx-body' }, body),
  )
}

// ---------------------------------------------------------------------------
// Sidebar entry icon — drawn with currentColor so it follows the host theme.
// A hub: one node feeding three downstream lanes.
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
    h('circle', { cx: 5.5, cy: 12, r: 2.4, fill: 'currentColor', opacity: 0.95 }),
    h('path', { d: 'M7.9 12h3.4M11.3 12l4.4-4.6M11.3 12l4.4 4.6M11.3 12h4.6', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
    h('circle', { cx: 18.2, cy: 6.4, r: 1.9, fill: 'currentColor', opacity: 0.8 }),
    h('circle', { cx: 18.2, cy: 12, r: 1.9, fill: 'currentColor', opacity: 0.95 }),
    h('circle', { cx: 18.2, cy: 17.6, r: 1.9, fill: 'currentColor', opacity: 0.8 }),
  )
}

/** The rail button. `props.label` is supplied by the sidebar; we keep the glyph. */
function SidebarEntry(props) {
  const p = props || {}
  return h('span', {
    title: p.label || 'WorkBuddy 中枢',
    style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%' },
  }, h(HubMark, { size: num(p.size) || 18 }))
}

// ---------------------------------------------------------------------------
// registration
// ---------------------------------------------------------------------------
const PLUGIN_ID = 'dsh-workbuddy-hub'

return {
  name: PLUGIN_ID,
  inject: ['slots'],
  apply(ctx) {
    // One rail icon whose id also addresses the central panel below.
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
      { name: 'sidebar.panellist', id: PLUGIN_ID, order: 28, label: 'WorkBuddy 中枢' },
      SidebarEntry,
    ))
    ctx.slots.inject('main', () => ctx.slots.register(
      { name: 'main', key: PLUGIN_ID },
      HubPanel,
    ))
  },
}
