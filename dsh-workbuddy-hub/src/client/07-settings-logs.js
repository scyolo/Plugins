// ---------------------------------------------------------------------------
// 设置 — two halves that must stay separate in the reader's mind:
//   * 插件连接: how this plugin reaches and authenticates to the gateway.
//   * 网关设置: the gateway's own persisted settings (read-mostly here).
// ---------------------------------------------------------------------------

function SettingsModule(props) {
  const p = props || {}
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [draft, setDraft] = React.useState(null)
  const [password, setPassword] = React.useState('')

  const status = useLoader(fetchStatus, [], 0)
  const gatewaySettings = useLoader(async () => (await gwData('/settings')).payload, [], 0)
  const process = useLoader(async () => {
    const { data } = await hostFetch('/process', { headers: { Accept: 'application/json' } })
    return data
  }, [], 4000)

  // Seed the editable draft once, then let the user own it until they save.
  React.useEffect(() => {
    if (draft !== null) return
    const config = obj(status.data && status.data.config)
    if (Object.keys(config).length === 0) return
    setDraft({
      baseUrl: str(config.baseUrl),
      gatewayDir: str(config.gatewayDir),
      launcher: str(config.launcher),
      pollSeconds: num(config.pollSeconds) || 15,
      autoLogin: config.autoLogin !== false,
      updateRepo: str(config.updateRepo),
      modelWatchMinutes: num(config.modelWatchMinutes) === 0 ? 0 : (num(config.modelWatchMinutes) || 15),
      intlModelAlias: config.intlModelAlias !== false,
    })
  }, [status.data, draft])

  const config = obj(status.data && status.data.config)
  const gateway = obj(status.data && status.data.gateway)
  const connected = gateway.reachable === true
  const authenticated = gateway.authenticated === true

  async function saveConfig() {
    if (!draft) return
    setBusy('save')
    setNotice(null)
    try {
      const body = { ...draft }
      if (password) body.panelPassword = password
      const { data } = await postJson('/settings', body)
      if (data.ok !== true) throw new Error(str(data.error) || '保存失败')
      setPassword('')
      const login = obj(data.login)
      setNotice(login.ok === true
        ? { tone: 'ok', text: '已保存，并已用该密码登录网关' }
        : { tone: 'warn', text: `已保存；网关登录未成功：${str(login.error) || '未知原因'}` })
      await status.reload()
      void p.onConfigChange && p.onConfigChange()
    } catch (error) {
      setNotice({ tone: 'bad', text: `保存失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function loginNow() {
    setBusy('login')
    setNotice(null)
    try {
      const { data } = await postJson('/login', password ? { password } : {})
      if (data.ok === true) {
        setPassword('')
        setNotice({ tone: 'ok', text: '登录成功' })
        await status.reload()
      } else {
        setNotice({ tone: 'bad', text: `登录失败：${str(data.error) || '密码不正确'}` })
      }
    } catch (error) {
      setNotice({ tone: 'bad', text: `登录失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function logoutNow() {
    setBusy('logout')
    try {
      await postJson('/logout', {})
      setNotice({ tone: 'info', text: '已注销面板会话' })
      await status.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `注销失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function processAction(action) {
    setBusy(`proc-${action}`)
    setNotice(null)
    try {
      const { data } = await postJson('/process', { action })
      if (data.ok !== true) throw new Error(str(data.error) || '操作失败')
      if (action === 'start') {
        // A spawned process is not a working gateway: report what the Host found.
        setNotice(data.alreadyRunning === true
          ? { tone: 'ok', text: '网关已在运行，已重新验证并自动登录' }
          : (data.ready === true
              ? { tone: 'ok', text: '网关已启动并响应 /health' }
              : { tone: 'warn', text: '进程已拉起，但网关暂未响应 /health；见下方输出' }))
      } else if (action === 'stop') {
        setNotice({ tone: 'info', text: str(data.stoppedRecordedPid) ? `已停止网关进程（PID ${str(data.stoppedRecordedPid)}）` : '已停止由本插件启动的网关进程' })
      } else if (action === 'detect') {
        const found = str(obj(data.config).gatewayDir)
        setNotice(found
          ? { tone: 'ok', text: `已找到网关目录：${found}` }
          : { tone: 'warn', text: '没有找到包含 wb_proxy.py 的目录，请手动填写' })
      } else {
        setNotice({ tone: 'ok', text: obj(data.gateway).reachable === true ? '网关可达' : '网关不可达' })
      }
      await Promise.all([process.reload(), status.reload()])
    } catch (error) {
      setNotice({ tone: 'bad', text: `操作失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function saveGatewayFlag(key, value) {
    setBusy(key)
    setNotice(null)
    try {
      const outcome = await gwAction('/settings/save', { [key]: value })
      if (!outcome.ok) throw new Error(outcome.message)
      setNotice({ tone: 'ok', text: outcome.message ? `已保存 ${key}：${outcome.message}` : `已保存 ${key}` })
      await gatewaySettings.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `保存失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  const gs = obj(gatewaySettings.data)
  const apiKeys = arr(gs.api_keys)
  const processView = obj(obj(process.data).process)

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,

    h(Card, { title: '插件连接', sub: '本插件如何访问网关（保存在本机，密码不进入页面脚本）' },
      h('div', { className: 'wbx-row' },
        h(Pill, { tone: connected ? 'ok' : 'bad' }, connected ? '网关在线' : '网关离线'),
        h(Pill, { tone: authenticated ? 'ok' : 'warn' }, authenticated ? '面板已登录' : '面板未登录'),
        str(gateway.error) ? h(Chip, { tone: 'bad' }, str(gateway.error)) : null,
      ),
      draft
        ? h('div', { className: 'wbx-form' },
            h(Field, {
              label: '网关地址',
              value: draft.baseUrl,
              placeholder: 'http://127.0.0.1:8788',
              onChange: value => setDraft({ ...draft, baseUrl: value }),
            }),
            h(Field, {
              label: '面板密码',
              type: 'password',
              value: password,
              placeholder: config.panelPasswordConfigured ? '已保存，留空则不修改' : '首次使用请填写',
              onChange: setPassword,
            }),
            h(Field, {
              label: '轮询间隔（秒）',
              value: draft.pollSeconds,
              onChange: value => setDraft({ ...draft, pollSeconds: value }),
            }),
            h('div', { className: 'wbx-field' },
              h('span', { className: 'wbx-field-label' }, '自动登录'),
              h('div', { className: 'wbx-row', style: { height: '30px' } },
                h(Switch, {
                  checked: draft.autoLogin === true,
                  label: '自动登录',
                  onChange: value => setDraft({ ...draft, autoLogin: value }),
                }),
                h('span', { className: 'wbx-muted' }, draft.autoLogin ? '保存后自动登录' : '手动登录'),
              )),
            h(Field, {
              className: 'wbx-form-wide',
              label: '网关目录（留空则自动探测）',
              value: draft.gatewayDir,
              placeholder: 'D:\\...\\workbuddy2api-hub\\wb-proxy',
              onChange: value => setDraft({ ...draft, gatewayDir: value }),
            }),
            h(Field, {
              className: 'wbx-form-wide',
              label: '启动脚本（留空则用目录内自带的 Python）',
              value: draft.launcher,
              placeholder: '留空即可；如 start-wb-proxy.bat',
              onChange: value => setDraft({ ...draft, launcher: value }),
            }),
            h(Field, {
              className: 'wbx-form-wide',
              label: '更新仓库（owner/repo，网关自身的更新链使用）',
              value: draft.updateRepo,
              placeholder: str(config.updateRepoDefault) || 'niyouqianma/workbuddy2api-hub',
              onChange: value => setDraft({ ...draft, updateRepo: value }),
            }),
            h(Field, {
              className: 'wbx-form-wide',
              label: '模型倍率巡检间隔（分钟，0 = 关闭）',
              value: draft.modelWatchMinutes,
              placeholder: '15',
              onChange: value => setDraft({ ...draft, modelWatchMinutes: value }),
            }),
            h(SwitchLine, {
              checked: draft.intlModelAlias !== false,
              onChange: value => setDraft({ ...draft, intlModelAlias: value }),
            }, '国际版 DeepSeek Flash 出站改名到付费 -sg（关闭后请求直达免费的 deepseek-v4.1-flash，需重启网关生效）'),
          )
        : h(Skeleton, { rows: 2 }),
      h('div', { className: 'wbx-row' },
        h(Btn, { variant: 'primary', mini: true, busy: busy === 'save', onClick: saveConfig }, '保存'),
        h(Btn, { mini: true, busy: busy === 'login', onClick: loginNow }, '立即登录'),
        h(Btn, { mini: true, variant: 'quiet', busy: busy === 'logout', onClick: logoutNow }, '注销会话'),
        h('span', { className: 'wbx-row-end' }),
        h('span', { className: 'wbx-muted wbx-mono' }, str(config.configPath)),
      ),
      h('p', { className: 'wbx-muted' },
        '面板密码只送到本机 Host（DSH 进程）用于换取网关会话令牌，浏览器脚本拿不到它；令牌保存在内存，网关重启后本插件会自动重新登录一次。'),
      // The repository only reaches the gateway as a start-time environment
      // variable, so a running process keeps the previous value. Saying so here is
      // what stops "I changed it and nothing happened".
      str(config.updateRepo) && str(config.updateRepoApplied) && str(config.updateRepo) !== str(config.updateRepoApplied)
        ? h(Notice, { tone: 'warn' },
            `更新仓库已改为 ${str(config.updateRepo)}，但当前运行的网关仍以 ${str(config.updateRepoApplied)} 启动；在「网关进程」里重启一次后生效。`)
        : (str(config.updateRepo) && !str(config.updateRepoApplied)
            ? h('p', { className: 'wbx-muted' },
                '当前网关不是由本插件启动的，无法确认它使用哪个仓库检查更新；用「网关进程 → 启动网关」接管后即可确认。')
            : null),
    ),

    h(Card, { title: '网关进程', sub: '可直接从这里启动/停止网关，不需要另外运行启动脚本' },
      h('div', { className: 'wbx-row' },
        h(Pill, { tone: processView.running || processView.adopted ? (gateway.reachable ? 'ok' : 'idle') : (gateway.reachable ? 'idle' : 'bad') },
          processView.running
            ? `本插件已启动 · PID ${str(processView.pid)}`
            : (processView.adopted
                ? `本插件早前启动 · PID ${str(obj(processView.adopted).pid)}`
                : (gateway.reachable ? '网关在运行（外部启动）' : '网关未运行'))),
        h('span', { className: 'wbx-row-end' }),
        h(Btn, {
          variant: 'primary', mini: true,
          busy: busy === 'proc-start',
          disabled: gateway.reachable === true,
          onClick: () => processAction('start'),
        }, '启动网关'),
        h(Btn, { mini: true, busy: busy === 'proc-probe', onClick: () => processAction('probe') }, '探测'),
        h(Btn, {
          mini: true, variant: 'danger',
          busy: busy === 'proc-stop',
          disabled: !processView.running && !processView.adopted && gateway.reachable !== true,
          title: '停止网关进程（插件重启后仍可通过记录的 PID 或端口停止）',
          onClick: () => processAction('stop'),
        }, '停止'),
        h(Btn, { mini: true, variant: 'quiet', busy: busy === 'proc-detect', onClick: () => processAction('detect') }, '重新探测目录'),
      ),
      h('p', { className: 'wbx-muted' },
        '启动使用网关目录下自带的 Python 运行时（python/python.exe -m wb_proxy），以隐藏窗口方式拉起，不会弹出额外控制台；也可在下方指定启动脚本覆盖。'),
      str(config.gatewayDir)
        ? h('p', { className: 'wbx-muted wbx-mono' },
            `网关目录：${str(config.gatewayDir)}`,
            config.gatewayDirDetected ? '（自动探测）' : '（手动指定）')
        : h(Notice, { tone: 'warn' }, '尚未找到网关目录：把网关解压到任意位置后点「重新探测目录」，或在下方手动填写。'),
      arr(processView.tail).length > 0
        ? h('div', {
            className: 'wbx-mono',
            style: {
              maxHeight: '180px', overflow: 'auto', fontSize: '11.5px', padding: '8px 10px',
              border: '1px solid var(--wbx-border)', borderRadius: '9px',
              background: 'var(--wbx-surface-inset)', color: 'var(--wbx-text)',
              whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
            },
          }, arr(processView.tail).slice(-60).join('\n'))
        : null,
      processView.lastExit
        ? h('p', { className: 'wbx-muted' }, `上次退出：code=${str(obj(processView.lastExit).code)} at ${str(obj(processView.lastExit).at)}`)
        : null,
    ),

    h(Card, { title: '网关设置', sub: gatewaySettings.error ? '' : '读取自网关 /settings' },
      gatewaySettings.error ? h(Notice, { tone: 'bad' }, gatewaySettings.error) : null,
      !gatewaySettings.data
        ? h(Skeleton, { rows: 3 })
        : h('div', null,
            h('div', { className: 'wbx-row' },
              h(SwitchLine, {
                checked: gs.stats_tz_beijing === true,
                disabled: busy === 'stats_tz_beijing',
                onChange: value => saveGatewayFlag('stats_tz_beijing', value),
              }, '统计时区按北京时间（固定 UTC+8）'),
            ),
            h('div', { className: 'wbx-row' },
              h(SwitchLine, {
                checked: gs.model_aliases_enabled === true,
                disabled: busy === 'model_aliases_enabled',
                onChange: value => saveGatewayFlag('model_aliases_enabled', value),
              }, '启用模型别名'),
            ),
            h(KV, { k: '面板默认密码', v: gs.panel_password_is_default ? h(Chip, { tone: 'bad' }, '仍是默认密码，请尽快修改') : '已修改' }),
            h(KV, { k: '鉴权', v: gs.auth_required ? '需要 API Key' : '不需要' }),
            h(KV, { k: '主 API Key', v: h('span', { className: 'wbx-mono' }, str(gs.api_key_masked) || '未设置') }),
            h(KV, { k: 'UI 语言', v: str(gs.ui_language) || '—' }),
          ),
    ),

    h(Card, { title: 'API Key', sub: apiKeys.length > 0 ? `${fmtInt(apiKeys.length)} 个` : '' },
      apiKeys.length === 0
        ? (gatewaySettings.data ? h(Empty, null, '网关未返回 API Key 列表（可能未登录或未启用多 Key）') : h(Skeleton, { rows: 2 }))
        : h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '名称'), h('th', null, '出口'), h('th', null, '密钥'),
                h('th', null, '模型限制'), h('th', { className: 'wbx-num' }, '并发'), h('th', null, '状态'))),
              h('tbody', null, apiKeys.map((row, index) => {
                const item = obj(row)
                const models = arr(item.models)
                return h('tr', { key: str(item.id) || index },
                  h('td', null, str(item.name) || '—'),
                  h('td', null, str(item.realm) || '通用'),
                  h('td', { className: 'wbx-mono' }, str(item.masked) || '—'),
                  h('td', { title: models.join(', ') }, models.length > 0 ? models.join(', ') : '不限'),
                  h('td', { className: 'wbx-num' }, num(item.concurrency_limit) > 0 ? fmtInt(item.concurrency_limit) : '—'),
                  h('td', null, h(Chip, { tone: item.enabled === false ? 'idle' : 'ok' }, item.enabled === false ? '已停用' : '启用')))
              })))),
      h('p', { className: 'wbx-muted' }, 'API Key 的增删改在网关原看板「设置」页完成；这里只读展示，避免两处并发写入互相覆盖。'),
    ),
  )
}

// ---------------------------------------------------------------------------
// 日志 — the gateway's own log feed.
// ---------------------------------------------------------------------------
function LogsModule(props) {
  const p = props || {}
  const [level, setLevel] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [applied, setApplied] = React.useState('')
  const [limit, setLimit] = React.useState(200)
  const [busy, setBusy] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  const [follow, setFollow] = React.useState(true)

  const logs = useLoader(async () => {
    const query = { limit }
    if (level) query.level = level
    if (applied) query.search = applied
    return (await gwData('/logs', { query })).payload
  }, [level, applied, limit], follow ? Math.max(5, num(p.pollSeconds) || 15) * 1000 : 0)

  const items = arr(logs.data && logs.data.logs)
  const counts = React.useMemo(() => {
    const acc = { ERROR: 0, WARN: 0, INFO: 0 }
    for (const row of items) {
      const value = str(obj(row).level).toUpperCase()
      if (acc[value] !== undefined) acc[value] += 1
    }
    return acc
  }, [items])

  async function clearLogs() {
    setBusy('clear')
    setNotice(null)
    try {
      const outcome = await gwAction('/logs/clear', {})
      if (!outcome.ok) throw new Error(outcome.message)
      setNotice({ tone: 'ok', text: '日志已清空' })
      await logs.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `清空失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /**
   * Download the gateway's own log file.
   *
   * `/logs/export` answers with `text/plain` + an attachment filename, not JSON,
   * so it goes through the Host's `/download` route rather than the JSON
   * passthrough. The gateway applies its own masking to those lines.
   */
  async function exportLogs() {
    setBusy('export')
    setNotice(null)
    try {
      const saved = await downloadFromGateway('/logs/export')
      setNotice({
        tone: 'ok',
        text: `已导出 ${str(saved.name)}（${fmtCompact(saved.bytes)} 字节）`,
      })
    } catch (error) {
      setNotice({ tone: 'bad', text: `导出失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  const mode = str(logs.data && logs.data.mode) || 'memory'
  const total = num(logs.data && logs.data.total)

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    logs.error ? h(Notice, { tone: 'bad' }, logs.error) : null,

    h(Card, {
      title: '日志',
      sub: `${mode === 'db' ? '数据库模式' : '内存缓冲'} · 返回 ${fmtInt(items.length)} / 共 ${fmtInt(total)} 条`,
      side: h('div', { className: 'wbx-row' },
        h(SwitchLine, { checked: follow, onChange: setFollow }, '自动刷新'),
        h(Btn, { mini: true, busy: logs.loading, onClick: () => logs.reload() }, '刷新')),
    },
      h('div', { className: 'wbx-row' },
        h('select', { className: 'wbx-select', value: level, onChange: event => setLevel(event.target.value) },
          h('option', { value: '' }, '全部级别'),
          h('option', { value: 'ERROR' }, 'ERROR'),
          h('option', { value: 'WARN' }, 'WARN'),
          h('option', { value: 'INFO' }, 'INFO')),
        h('select', { className: 'wbx-select', value: String(limit), onChange: event => setLimit(Number(event.target.value)) },
          h('option', { value: '100' }, '100 条'),
          h('option', { value: '200' }, '200 条'),
          h('option', { value: '500' }, '500 条'),
          h('option', { value: '1000' }, '1000 条')),
        h('input', {
          className: 'wbx-input wbx-search',
          placeholder: '搜索内容 / 标签',
          value: search,
          onChange: event => setSearch(event.target.value),
          onKeyDown: event => { if (event.key === 'Enter') setApplied(search.trim()) },
        }),
        h(Btn, { mini: true, onClick: () => setApplied(search.trim()) }, '搜索'),
        applied ? h(Btn, { mini: true, variant: 'quiet', onClick: () => { setSearch(''); setApplied('') } }, '清除') : null,
        h('span', { className: 'wbx-row-end' }),
        h(Chip, { tone: counts.ERROR > 0 ? 'bad' : undefined }, `错误 ${fmtInt(counts.ERROR)}`),
        h(Chip, { tone: counts.WARN > 0 ? 'warn' : undefined }, `警告 ${fmtInt(counts.WARN)}`),
        h(Chip, null, `信息 ${fmtInt(counts.INFO)}`),
      ),

      items.length === 0
        ? (logs.loading ? h(Skeleton, { rows: 4 }) : h(Empty, null, '没有匹配的日志'))
        : h('div', { className: 'wbx-logs' }, items.slice().reverse().map((row, index) => {
            const item = obj(row)
            const lvl = str(item.level).toUpperCase() || 'INFO'
            return h('div', { className: 'wbx-log', key: str(item.id) || index },
              h('span', { className: 'wbx-log-time' }, str(item.ts) || '—'),
              h('span', { className: 'wbx-log-level', 'data-level': lvl }, lvl),
              h('span', { className: 'wbx-log-tag', title: str(item.tag) }, str(item.tag) || '—'),
              h('span', { className: 'wbx-log-msg' }, str(item.msg)))
          })),

      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, busy: busy === 'clear', variant: 'danger', onClick: clearLogs }, '清空日志'),
        h(Btn, { mini: true, busy: busy === 'export', onClick: exportLogs, title: '把网关日志下载为文本文件' }, '导出日志'),
        h('span', { className: 'wbx-row-end' }),
        str(logs.data && logs.data.stored) && mode === 'db'
          ? h('span', { className: 'wbx-muted' }, `库内 ${fmtInt(logs.data.stored)} 条 · ${fmtCompact(logs.data.db_bytes)} B`)
          : null,
      ),
    ),
  )
}
