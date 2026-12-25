// Only translate known server codes. Transport messages can contain account data.
const GITHUB_ISSUES = {
  EAC_LANE_UNAVAILABLE: '当前 DSH 环境未提供 GitHub 授权通道。',
  EAC_BINDING_UNCONFIRMED: '网关未确认授权请求，请稍后重新登录。',
  EAC_EGRESS_INACTIVE: '订阅代理中继未运行，无法通过当前出口连接授权网关。',
  EAC_EGRESS_INVALID: '无法读取代理设置，请检查代理地址。',
  EAC_EGRESS_AUTH_REQUIRED: '代理需要登录，请检查代理授权。',
  EAC_EGRESS_UNRESPONSIVE: '代理暂无响应，请检查代理连接。',
  EAC_GATEWAY_UNREACHABLE: '无法连接授权网关，请检查网络连接。',
  EAC_GATEWAY_TIMEOUT: '授权网关响应超时，请稍后重试。',
  EAC_GATEWAY_INVALID_RESPONSE: '授权网关返回的数据无效，请稍后重试。',
  EAC_AUTH_PERSIST_FAILED: '无法在本机保存授权，请检查 DSH 数据目录的写入权限。',
}

function githubIssue(code) {
  return Object.hasOwn(GITHUB_ISSUES, code) ? GITHUB_ISSUES[code] : ''
}

// The login attempt lives only in the open hub. Leaving the tab pauses polling,
// and returning resumes the same attempt until the ten-minute deadline.
function GitHubAccess({ attempt }) {
  const status = useLoader(async () => {
    const data = await clientAccountRequest('/eac/status')
    if (typeof data.authorized !== 'boolean') throw new Error('无法读取 GitHub 授权状态。')
    return data
  }, [], 0)
  const [pending, setPending] = useState(attempt.current)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [diagnostics, setDiagnostics] = useState(null)
  const changing = useRef(false)
  const data = obj(status.data)
  const authorized = data.authorized === true && !data.unverified
  const canStart = data.available !== false && data.configured !== false
  const label = !canStart ? '通道未配置' : data.unverified ? '待复查' : authorized ? '已授权' : '待授权'
  const issue = notice || (!pending && !status.error && !status.loading && githubIssue(
    diagnostics ? diagnostics.code : data.network?.code))
  const gateway = { reachable: '可连接', unreachable: '无法连接', unconfigured: '未配置' }[diagnostics?.gateway]
  const egress = diagnostics?.egress
  const outlet = diagnostics?.gateway === 'unconfigured' ? '未检测' : egress?.mode === 'subscription' ? '订阅代理'
    : ({ custom: '客户端代理', system: '系统代理', environment: '环境变量代理', direct: '直连' })[egress?.source]

  function refresh() {
    setDiagnostics(null)
    setNotice('')
    void status.reload()
  }

  function remember(next) {
    attempt.current = next
    setDiagnostics(null)
    setPending(next)
  }

  useEffect(() => {
    if (!pending || busy) return
    let active = true
    let timer
    async function poll() {
      if (!active || changing.current) return
      if (Date.now() - pending.startedAt >= 600000) {
        remember(null)
        setNotice('授权已过期，请重新登录。')
        return
      }
      try {
        const result = await clientAccountRequest('/eac/login/poll?link=' + encodeURIComponent(pending.link), undefined, 22000)
        if (!active || changing.current) return
        if (result.status === 'ok' || result.status === 'expired') {
          remember(null)
          setNotice(result.status === 'expired' ? '授权已过期，请重新登录。' : '')
          void status.reload()
          return
        }
        setNotice(result.status === 'unstarred' ? '仓库尚未标星，请在授权页完成后重新检查。' : '')
      } catch (err) {
        if (!active || changing.current) return
        if (['EAC_AUTH_EXPIRED', 'EAC_BAD_LINK', 'EAC_AUTH_REQUIRED', 'EAC_LOGIN_CANCELLED'].includes(err.code)) {
          remember(null)
          setNotice('本次授权已结束，请重新登录。')
          return
        }
        setNotice((githubIssue(err.code) || '暂时无法确认授权。') + '正在重试。')
      }
      timer = setTimeout(poll, 2500)
    }
    timer = setTimeout(poll, 2500)
    return () => { active = false; clearTimeout(timer) }
  }, [pending, busy])

  async function run(action) {
    if (changing.current) return
    if (action === 'logout' && !window.confirm('确认退出此设备上的 GitHub 授权？')) return
    changing.current = true
    setBusy(action)
    setNotice('')
    setDiagnostics(null)
    try {
      if (action === 'start') {
        const result = await clientAccountRequest('/eac/login/start', {}, 30000)
        const url = safeHubLink(result.url)
        if (!url || !/^[\w-]{16,64}$/.test(result.link)) {
          throw new Error('无效的授权链接。')
        }
        remember({ link: result.link, url, startedAt: Date.now() })
      } else if (action === 'cancel') {
        const result = await clientAccountRequest('/eac/login/cancel?link=' + encodeURIComponent(pending.link), {})
        if (result.ok !== true && result.status !== 'ok') throw new Error()
        remember(null)
        void status.reload()
      } else if (action === 'diagnostics') {
        setDiagnostics(await clientAccountRequest('/eac/diagnostics', undefined, 22000))
      } else if (action === 'logout') {
        const result = await clientAccountRequest('/eac/logout', {})
        if (result.ok !== true) throw new Error()
        void status.reload()
      }
    } catch (error) {
      setNotice(githubIssue(error.code) || (action === 'cancel'
        ? '取消未确认，将继续检查授权状态。' : '操作失败，请检查账号服务和网络连接。'))
    } finally {
      changing.current = false
      setBusy('')
    }
  }

  return h('div', { className: 'wbx-stack' },
    h(Card, {
      title: 'GitHub · EAC',
      side: h(Btn, { mini: true, busy: status.loading, disabled: !!busy || !!pending, onClick: refresh }, '刷新'),
    },
      status.error ? h(Notice, { tone: 'warn' }, status.error) : null,
      !status.data && status.loading ? h(Skeleton, null) : null,
      status.data && !status.error ? h('div', { className: 'wbx-row' },
        h(Pill, { tone: authorized ? 'ok' : 'warn' }, label),
        data.login ? h('strong', null, '@' + str(data.login)) : null,
        data.repo ? h('span', { className: 'wbx-muted' }, str(data.repo)) : null,
        data.local && typeof data.starred === 'boolean' ? h(Chip, null, data.starred ? '已标星' : '未标星') : null,
        data.checkedAt ? h('span', { className: 'wbx-muted' }, '检查于 ' + fmtTime(data.checkedAt, { seconds: false })) : null) : null,
      issue ? h(Notice, { tone: 'warn' }, issue) : null,
      pending ? h('div', { className: 'wbx-row' },
        h('span', { role: 'status' }, '等待 GitHub 授权'),
        h('a', { className: 'wbx-update-link', href: pending.url, target: '_blank', rel: 'noopener noreferrer' }, '打开授权页'),
        h(Btn, { onClick: () => run('cancel'), busy: !!busy }, '取消登录'))
        : status.data && !status.error && h('div', { className: 'wbx-row' },
          canStart && !authorized ? h(Btn, { variant: 'primary', disabled: !!busy || status.loading, busy: busy === 'start', onClick: () => run('start') }, '使用 GitHub 登录') : null,
          h(Btn, { disabled: !!busy || status.loading, busy: busy === 'diagnostics', onClick: () => run('diagnostics') }, '网络诊断'),
          data.local ? h(Btn, { variant: 'quiet', disabled: !!busy || status.loading, onClick: () => run('logout') }, '退出授权') : null)),
    diagnostics ? h(Card, { title: '网络诊断' },
      h(KV, { k: '网关', v: gateway || '未知' }),
      h(KV, { k: '网络出口', v: outlet || '未知' }),
      diagnostics.checkedAt ? h(KV, { k: '诊断时间', v: fmtTime(diagnostics.checkedAt, { seconds: true }) }) : null) : null)
}
