// ---------------------------------------------------------------------------
// WorkBuddy 网关更新
//
// One question: is the gateway this panel talks to older than the newest stable
// release? Two different processes answer the two halves of that:
//
//   * discovery — this plugin's Host half asks GitHub (routes `/update`,
//     `/update/check`, `/update/preferences`). It answers even when the gateway's
//     own updater is stale, which is exactly the case on an installation made from
//     the v2.0.1/v2.1.x portable package: its bundled `wb_updates.py` still points
//     at a repository that no longer exists, so its 检查更新 answers `HTTP 404`.
//   * installation — the gateway's own updater owns it (`POST /updates/install`),
//     because a running process is the only thing that knows its port, its package
//     layout and its retained backups. The panel queues that request and shows the
//     progress the gateway reports.
//
// The panel never downloads an archive itself, and never claims a version changed
// until the gateway comes back *reporting* that version.
// This page owns ONLY the Python gateway runtime. The plugin package itself is
// updated from the shell's single global 「插件更新」 view (PluginUpdateCenter).
// ---------------------------------------------------------------------------

/** How the gateway's own update chain advertises itself on `/updates`. */
function updateChainState(status, config) {
  const s = obj(status)
  const gateway = obj(s.gateway)
  if (gateway.reachable !== true) {
    return {
      tone: 'idle',
      label: '网关离线',
      detail: '网关未运行，无法安装或回退；发现更新仍然可用。',
      installable: false,
    }
  }
  const repo = str(obj(config).updateRepo)
  const applied = str(obj(config).updateRepoApplied)
  if (repo && applied && repo !== applied) {
    // The repository change only reaches the gateway as a start-time environment
    // variable, so a running process still holds the previous value.
    return {
      tone: 'warn',
      label: '需重启网关',
      detail: `安装源为 ${applied}（当前运行的网关以它启动）；改成 ${repo} 需要先「停止」再「启动」网关才会生效。`,
      installable: false,
    }
  }
  if (repo && !applied) {
    return {
      tone: 'warn',
      label: '更新源未生效',
      detail: '网关不是由本插件启动的，无法确认它使用哪个仓库检查更新；在「设置 → 网关进程」点「停止」再「启动」即可接管。',
      installable: false,
    }
  }
  return {
    tone: 'ok',
    label: '可安装',
    detail: `安装源 ${repo || '网关内置默认仓库'}：网关将自行下载、校验并替换程序文件。`,
    installable: true,
  }
}

/** The gateway's own answer from `/updates`, normalized for display. */
function gatewayUpdateState(payload) {
  const data = obj(payload)
  const install = obj(data.installation)
  return {
    reported: Object.keys(data).length > 0,
    currentVersion: str(data.current_version),
    latestVersion: str(data.latest_version),
    updateAvailable: data.update_available === true,
    enabled: data.enabled === true,
    checking: data.checking === true,
    lastAttempt: str(data.last_attempt),
    lastSuccess: str(data.last_success),
    lastError: str(data.last_error),
    releaseUrl: str(data.release_url),
    installEnabled: data.install_enabled === true,
    rollbackEnabled: data.rollback_enabled === true,
    state: str(install.state) || 'idle',
    stateVersion: str(install.version),
    stateMessage: str(install.message),
    stateUpdatedAt: str(install.updated_at),
  }
}

/** The states an install/rollback task passes through, in the gateway's own words. */
const INSTALL_STATE_LABELS = {
  idle: '空闲',
  queued: '已排队',
  downloading: '下载中',
  verifying: '校验中',
  backing_up: '备份中',
  stopping: '停止网关',
  applying: '安装文件',
  restoring: '恢复文件',
  restarting: '重启网关',
  checking: '健康检查',
  succeeded: '已完成',
  restored: '已回退',
  rolling_back: '正在回退',
  rolled_back: '已回退',
  failed: '失败',
  unavailable: '不可用',
}

/** True while the gateway says a task is still running. */
const INSTALL_ACTIVE_STATES = new Set([
  'queued', 'downloading', 'verifying', 'backing_up', 'stopping',
  'applying', 'restoring', 'restarting', 'checking', 'rolling_back',
])

function installStateLabel(state) {
  const text = str(state) || 'idle'
  return INSTALL_STATE_LABELS[text] || text
}

function installStateTone(state) {
  const text = str(state)
  if (text === 'succeeded' || text === 'restored' || text === 'rolled_back') return 'ok'
  if (text === 'failed') return 'bad'
  if (INSTALL_ACTIVE_STATES.has(text)) return 'accent'
  return 'idle'
}

/**
 * Classify a release note into what this plugin can actually act on.
 *
 * 发布说明 covers the WorkBuddy gateway. Its built-in CodeArts exit has a
 * separate release cycle from the DSH CodeArts service used by this panel.
 *
 * Verdicts:
 *   skip  — outside the panel's coverage (CodeArts, TTS/ASR, images, MCP, agents…)
 *   using — something this panel already shows today
 *   adopt — a gateway improvement this panel can surface a little better
 */
const NOTE_SCOPES = [
  // --- outside this panel's coverage ---------------------------------------
  { verdict: 'skip', re: /CodeArts|codearts/i, scope: 'CodeArts' },
  { verdict: 'skip', re: /语音|TTS|ASR|audio\//i, scope: '语音' },
  { verdict: 'skip', re: /去水印|strip-watermark|生图|改图|生视频|文本嵌入|embeddings|\/mcp\b|MCP 服务|MCP 媒体/i, scope: '媒体 / MCP' },
  { verdict: 'skip', re: /^MCP/i, scope: '媒体 / MCP' },
  { verdict: 'skip', re: /智能体/i, scope: '智能体' },
  // --- already surfaced by this panel -------------------------------------
  { verdict: 'using', re: /临期|expiring/i, scope: '账号' },
  { verdict: 'using', re: /不可续期|invalid_grant|凭证/i, scope: '账号' },
  { verdict: 'using', re: /降级链|fallback_from|6004/i, scope: '用量 / 降级' },
  { verdict: 'using', re: /全量备份|数据备份|备份与恢复/i, scope: '更新 / 备份' },
  { verdict: 'using', re: /积分换算|性能分位|用量与请求列表|请求列表|用量明细/i, scope: '用量' },
  { verdict: 'using', re: /账号表 11 列|账号表列宽|账号表/i, scope: '账号' },
  // --- gateway improvements this panel can surface better ----------------
  { verdict: 'adopt', re: /日志/i, scope: '日志' },
  { verdict: 'adopt', re: /用量|请求列表|加载|提速|gzip/i, scope: '用量' },
  { verdict: 'adopt', re: /更新源|更新包|便携|仓库/i, scope: '更新' },
  { verdict: 'adopt', re: /签到|活跃|连登|猫猫|旅行|任务|福利|排程/i, scope: '自动化' },
  { verdict: 'adopt', re: /黑名单/i, scope: '设置' },
  { verdict: 'adopt', re: /默认出口|出口感知|统一模型/i, scope: '网关' },
]

/** Trim one changelog bullet down to a readable line for the 采纳建议 table. */
function noteHeadline(text) {
  return str(text)
    .replace(/\*\*/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110)
}

/**
 * Split one release's body into classified notes.
 *
 * Only `- **…**` bullets are considered: those carry the actual change, while the
 * 「全量测试」 line and the `## vX` headings are noise for a decision table. A note
 * that matches nothing stays `adopt` with scope 网关 rather than being dropped —
 * better to over-report a gateway change than to silently hide one.
 */
function classifyNotes(body) {
  const out = []
  for (const raw of str(body).split(/\r?\n/)) {
    const line = raw.trim()
    if (!/^[-*]\s/.test(line) || !/\*\*/.test(line)) continue
    const text = noteHeadline(line.replace(/^[-*]\s+/, ''))
    if (!text || /^全量测试/.test(text)) continue
    const hit = NOTE_SCOPES.find(entry => entry.re.test(text))
    out.push({
      text,
      verdict: hit ? hit.verdict : 'adopt',
      scope: hit ? hit.scope : '网关',
    })
    if (out.length >= 60) break
  }
  return out
}

/**
 * Classify every release the user would actually install.
 *
 * The question 「点更新时会采纳什么」 is about the whole jump (here v2.1.3 →
 * v2.3.5), not only the newest tag — a CodeArts note from v2.3.2 is just as
 * skipped as one from v2.3.5. So this walks every release Newer than the running
 * gateway and tags each row with its version. Identical bullets (the same change
 * repeated across patch releases) are collapsed to their newest occurrence.
 */
function classifyUpgrade(releases, currentVersion) {
  const rows = []
  const seen = new Set()
  for (const entry of arr(releases)) {
    const release = obj(entry)
    const version = str(release.version)
    if (!version) continue
    if (release.newer !== true && !isVersionNewer(version, currentVersion)) continue
    for (const note of classifyNotes(release.notes)) {
      if (seen.has(note.text)) continue
      seen.add(note.text)
      rows.push({ ...note, version })
    }
  }
  return rows.slice(0, 60)
}

/** Local copy of the compare used by the Host, so the view never drifts from it. */
function isVersionNewer(candidate, current) {
  const a = String(candidate || '').split('.').map(part => Number(part) || 0)
  const b = String(current || '').split('.').map(part => Number(part) || 0)
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const left = a[i] || 0
    const right = b[i] || 0
    if (left !== right) return left > right
  }
  return false
}

/** One "have → want" pair. */
function VersionPair(props) {
  const p = props || {}
  return h('div', { className: 'wbx-update-pair' },
    h('div', { className: 'wbx-update-version' },
      h('span', { className: 'wbx-update-version-k' }, p.currentLabel || '当前'),
      h('span', {
        className: 'wbx-update-version-v',
        'data-tone': p.currentTone || 'idle',
        title: p.currentTitle || undefined,
      }, str(p.current) || '未知')),
    p.next
      ? h('span', { className: 'wbx-update-arrow', 'aria-hidden': true }, '→')
      : null,
    p.next
      ? h('div', { className: 'wbx-update-version' },
          h('span', { className: 'wbx-update-version-k' }, p.nextLabel || '最新'),
          h('span', {
            className: 'wbx-update-version-v',
            'data-tone': p.nextTone || 'accent',
            title: p.nextTitle || undefined,
          }, str(p.next)))
      : null)
}

/** One-line summary of the gateway's data-backup state (v2.2.7+). */
function dataBackupSummary(payload) {
  const data = obj(payload)
  const phase = str(data.phase) || 'idle'
  return {
    phase,
    id: str(data.id),
    files: num(data.files),
    bytes: num(data.bytes),
    groups: arr(data.groups),
    active: phase !== 'idle' && phase !== '',
  }
}

/** Queue an export of the gateway's own data archive (accounts, settings, usage). */
async function exportDataBackup() {
  return downloadFromGateway('/settings/data-backup/export')
}

function UpdatesModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [background, setBackground] = React.useState(null)
  const [sourceType, setSourceType] = React.useState('')
  const [sourceValue, setSourceValue] = React.useState('')
  const [confirmInstall, setConfirmInstall] = React.useState(false)
  const [confirmRollback, setConfirmRollback] = React.useState('')

  // Two independent reads: what this plugin discovered, and what the gateway's own
  // update chain reports. They answer different questions and either can be down.
  const status = useLoader(fetchStatus, [], pollMs * 2)
  const update = useLoader(fetchUpdate, [], pollMs * 2)
  const gatewayUpdates = useLoader(async () => (await gwData('/updates')).payload, [], pollMs * 2)
  const backups = useLoader(async () => (await gwData('/updates/backups')).payload, [], pollMs * 6)
  // Data backup arrived in v2.2.7 (`/settings/data-backup`). A build without it
  // answers 404, and the card is then not rendered at all rather than showing a
  // permanent failure for a feature that version never had.
  const dataBackup = useLoader(async () => {
    const result = await gwData('/settings/data-backup')
    return { ok: result.ok, error: result.error, payload: result.payload }
  }, [], pollMs * 10)

  const updateData = obj(update.data && update.data.update)
  const config = obj(status.data && status.data.config)
  const source = obj(updateData.source)
  const gateway = gatewayUpdateState(gatewayUpdates.data)
  const chain = updateChainState(obj(update.data), config)
  const active = INSTALL_ACTIVE_STATES.has(gateway.state)
  /** The gateway dashboard, for the manual steps and the OAuth note. */
  const dashboardUrl = str(config.baseUrl) || 'http://127.0.0.1:8788/'

  // Seed the editable source from the saved preference, and re-seed when a check
  // result changes it. Keyed on the value itself, so typing is never clobbered by
  // the 15-second poll returning an identical answer.
  const seedKey = `${str(source.type)}|${str(source.value)}|${updateData.background === true ? 1 : 0}`
  React.useEffect(() => {
    if (background !== null && sourceType) return
    setSourceType(str(source.type) || 'none')
    setSourceValue(str(source.value))
    setBackground(updateData.background === true)
  }, [seedKey, background, sourceType, source])

  /** While a task runs, poll faster: the gateway reports each step. */
  const installPollMs = active ? 2000 : 0
  const installStatus = useLoader(
    async () => active ? (await gwData('/updates')).payload : gatewayUpdates.data,
    [active],
    installPollMs,
  )

  // A finished install changes the running build; the header and the discovery
  // card must both be told, or the panel would keep showing the old version.
  const finishedState = str(obj(installStatus.data).installation
    ? obj(obj(installStatus.data).installation).state
    : gateway.state)
  React.useEffect(() => {
    if (finishedState === 'succeeded' || finishedState === 'restored' || finishedState === 'rolled_back') {
      void status.reload()
      void update.reload()
    }
  }, [finishedState])

  async function runCheck() {
    setBusy('check')
    setNotice(null)
    try {
      const next = await checkUpdate()
      const latest = str(next.latestVersion)
      const skipped = str(next.skipped)
      if (str(next.lastError)) {
        setNotice({ tone: 'warn', text: `检查失败：${str(next.lastError)}（${str(next.source && next.source.label)}）` })
      } else if (next.configured === false || next.source && next.source.configured === false) {
        // Nothing was asked: with 来源类型 = 不检查 there is no repository to read.
        // Saying "已是最新版本" here would be an answer to a question nobody asked.
        setNotice({ tone: 'warn', text: '当前没有可用的更新源：先选择来源并保存，再检查。' })
      } else if (skipped === 'already running') {
        setNotice({ tone: 'info', text: '上一次检查还在进行，稍后再试。' })
      } else if (next.unknownCurrent === true) {
        setNotice({ tone: 'warn', text: `已读到最新稳定版 ${latest || '—'}，但还没读到网关自身版本；确认网关在线后再检查一次。` })
      } else if (next.updateAvailable === true) {
        setNotice({ tone: 'ok', text: `发现新版本 ${latest}（当前 ${str(next.currentVersion)}）` })
      } else if (skipped) {
        setNotice({ tone: 'info', text: `本次检查未执行（${skipped}）；没有发出任何请求。` })
      } else {
        setNotice({
          tone: 'ok',
          text: latest
            ? `已是最新版本 ${str(next.currentVersion)}（仓库最新 ${latest}）`
            : `已是最新版本 ${str(next.currentVersion)}`,
        })
      }
      await Promise.all([update.reload(), status.reload()])
    } catch (error) {
      setNotice({ tone: 'bad', text: `检查更新失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function savePreferences(patch, label) {
    setBusy('save-prefs')
    setNotice(null)
    try {
      const next = await saveUpdatePreferences(patch)
      setNotice({
        tone: 'ok',
        text: `${label}已保存${obj(next.source).configured ? '' : '（尚无可用更新源）'}`,
      })
      await Promise.all([update.reload(), status.reload()])
    } catch (error) {
      setNotice({ tone: 'bad', text: `保存失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /** Queue the gateway's own install for the release discovery just found. */
  async function installLatest() {
    if (!confirmInstall) {
      setConfirmInstall(true)
      setNotice({
        tone: 'warn',
        text: '安装会先停止网关、替换程序文件再重启；确认请再点一次「确认安装」。数据目录（账号 / 用量）不会被替换。',
      })
      return
    }
    setConfirmInstall(false)
    setBusy('install')
    setNotice(null)
    try {
      // The gateway refuses unless its own check last succeeded, and its check
      // answers `HTTP 404` on builds that still point at the retired repository.
      // So ask it to check first with the repository it was started with, then
      // queue the install it just validated.
      const checked = await gwAction('/updates/check', {})
      if (!checked.ok) throw new Error(checked.message)
      const payload = obj(checked.payload)
      if (payload.update_available !== true) {
        const reason = str(payload.last_error) || str(payload.msg) || '网关检查后认为没有可安装的新版本'
        setNotice({
          tone: 'warn',
          text: `网关未确认可安装：${reason}。若网关报 HTTP 404，说明它仍在检查已停用的旧仓库——在「设置 → 网关进程」重启一次网关，让它带上 WB_UPDATE_REPO 后再试。`,
        })
        return
      }
      const queued = await gwAction('/updates/install', {})
      if (!queued.ok) throw new Error(queued.message)
      setNotice({
        tone: 'ok',
        text: `安装任务已排队（${str(obj(queued.payload).version) || str(payload.latest_version)}）；网关会自行重启，进度见下方。`,
      })
      await gatewayUpdates.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `安装失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /** Download the gateway's full data archive (accounts + settings + usage). */
  async function downloadBackup() {
    setBusy('export-backup')
    setNotice(null)
    try {
      const saved = await exportDataBackup()
      setNotice({ tone: 'ok', text: `已导出 ${str(saved.name)}（${fmtCompact(saved.bytes)} 字节）` })
      await dataBackup.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `导出备份失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /**
   * Queue a restore of one retained backup.
   *
   * Two steps, like the install button: a rollback stops and restarts the gateway,
   * and a mis-click on the wrong row would otherwise downgrade a running service.
   */
  async function rollbackTo(version) {
    const target = str(version)
    if (!target) return
    if (confirmRollback !== target) {
      setConfirmRollback(target)
      setNotice({
        tone: 'warn',
        text: `回退到 ${target} 会停止网关并恢复该备份的程序文件（accounts / usage 不动）；确认请再点一次该行的「确认回退」。`,
      })
      return
    }
    setConfirmRollback('')
    setBusy(`rollback:${target}`)
    setNotice(null)
    try {
      const result = await gwAction('/updates/rollback', { version: target })
      if (!result.ok) throw new Error(result.message)
      setNotice({ tone: 'ok', text: `回退任务已排队：将恢复到 ${target}；进度见下方。` })
      await gatewayUpdates.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `回退失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  const releases = arr(updateData.releases)
  const backupRows = arr(backups.data && backups.data.backups)
  const notes = str(updateData.notes)
  /** Every note between the running gateway and the newest release, classified. */
  const adoptableNotes = classifyUpgrade(releases, str(updateData.currentVersion))
  const currentVersion = str(updateData.currentVersion) || '未知'
  const latestVersion = str(updateData.latestVersion)
  const available = updateData.updateAvailable === true
  const gatewayVersion = str(obj(obj(update.data).gateway).version)
  const sourceHint = sourceType === 'github'
    ? 'owner/repo，默认 niyouqianma/workbuddy2api-hub'
    : sourceType === 'manifest'
      ? 'https://…/update.json，返回 { tag | version, url, notes } 或 { latest: { … } }'
      : sourceType === 'file'
        ? '本机清单文件路径，例如 D:\\builds\\update.json'
        : sourceType === 'npm'
          ? '包名，例如 workbuddy2api-hub'
          : '选择一种更新源后保存'

  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-page-head' },
      h('div', { className: 'wbx-page-head-text' },
        h('h2', { className: 'wbx-page-title' }, 'WorkBuddy 网关更新'),
        h('p', { className: 'wbx-page-sub' }, '这里只管理 WorkBuddy 网关运行时（Python 网关）的版本、发布说明、安装与回退。汇流中枢插件本体的更新请在顶部「插件更新」中统一处理。')),
      h('span', { className: 'wbx-page-hint' }, '仅作用于 WorkBuddy 网关')),
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    update.error ? h(Notice, { tone: 'bad' }, `更新状态读取失败：${update.error}`) : null,

    // ================= 版本对照 =================
    h(Card, {
      title: '网关版本',
      sub: source.configured ? str(source.label) : '未配置更新源',
      side: h('div', { className: 'wbx-row' },
        // One status line only: the notice below already explains a failure, so the
        // pill does not repeat it as a second "上次检查失败".
        h(Pill, {
          tone: updateData.lastError ? 'warn' : (available ? 'warn' : (latestVersion ? 'ok' : 'idle')),
        }, available
          ? `有新版本 ${latestVersion}`
          : (latestVersion ? '已是最新' : '尚未检查')),
        h(Btn, { mini: true, busy: busy === 'check' || updateData.checking === true, onClick: runCheck }, '立即检查')),
    },
      update.loading && !update.data
        ? h(Skeleton, { rows: 2 })
        : h('div', { className: 'wbx-stack' },
            h(VersionPair, {
              currentLabel: '网关当前版本',
              current: currentVersion,
              currentTone: updateData.unknownCurrent === true ? 'idle' : 'idle',
              currentTitle: gatewayVersion && gatewayVersion !== currentVersion
                ? `网关心跳报告 ${gatewayVersion}`
                : undefined,
              next: latestVersion || '',
              nextLabel: '仓库最新稳定版',
              nextTone: available ? 'warn' : 'accent',
              nextTitle: str(updateData.publishedAt) ? `发布 ${fmtIso(updateData.publishedAt)}` : undefined,
            }),
            h('p', { className: 'wbx-update-headline' },
              updateData.unknownCurrent === true
                ? '还没读到网关自身的版本号：网关离线时无法回答「是否需要更新」。'
                : available
                  ? `网关落后 ${str(updateData.latestVersion)}：${notes ? '下方是发布说明，安装入口在「安装与回退」。' : '安装入口在「安装与回退」。'}`
                  : latestVersion
                    ? '当前网关已是最新的稳定版。'
                    : '尚未检查过；背景检查默认关闭，点「立即检查」只发生一次请求。'),
            updateData.lastError
              ? h(Notice, { tone: 'warn' }, `上次检查失败：${str(updateData.lastError)}`)
              : null,
            h('div', { className: 'wbx-update-grid' },
              h(KV, { k: '上次检查', v: fmtIso(updateData.lastAttempt) }),
              h(KV, { k: '上次成功', v: fmtIso(updateData.lastSuccess) }),
              h(KV, {
                k: '自动检查',
                v: updateData.background
                  ? `每 ${fmtInt(num(obj(updateData.policy).intervalHours) || 24)} 小时一次`
                  : '关闭',
              }),
              h(KV, {
                k: '下次检查',
                v: updateData.background ? fmtIso(updateData.nextDueAt) : '—',
              }),
              h(KV, { k: '本插件版本', v: str(obj(status.data && status.data.plugin).version) || '—' }),
              h(KV, { k: '网关心跳版本', v: gatewayVersion || '—' })),
            str(updateData.releaseUrl)
              ? h('div', { className: 'wbx-row' },
                  h('a', {
                    className: 'wbx-update-link',
                    href: str(updateData.releaseUrl),
                    target: '_blank',
                    rel: 'noreferrer',
                  }, '打开发布页 ↗'),
                  str(updateData.portableZip)
                    ? h('span', { className: 'wbx-muted' },
                        `便携包 ${str(updateData.portableZip)}`,
                        updateData.hasChecksums === true ? ' · 附 SHA256SUMS' : '')
                    : null)
              : null,
          ),
    ),

    // ================= 发布说明 =================
    notes
      ? h(Card, {
          title: '发布说明',
          sub: `${str(updateData.latestTag) || latestVersion}${str(updateData.publishedAt) ? ` · 发布于 ${fmtIso(updateData.publishedAt)}` : ''}`,
        },
          h('pre', { className: 'wbx-update-notes' }, notes))
      : null,

    // ================= 采纳建议（按本插件是否接管来分类） =================
    //
    // 网关内置的 CodeArts 出口与 DSH 的独立 CodeArts 服务各自更新。
    adoptableNotes.length > 0
      ? h(Card, {
          title: '采纳建议',
          sub: `按本插件的覆盖范围分类 · ${fmtInt(adoptableNotes.length)} 条`,
          side: h('div', { className: 'wbx-row' },
            h(Chip, { tone: 'ok' }, `采纳 ${fmtInt(adoptableNotes.filter(item => item.verdict !== 'skip').length)}`),
            h(Chip, { tone: 'idle' }, `跳过 ${fmtInt(adoptableNotes.filter(item => item.verdict === 'skip').length)}`)),
        },
          h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '结论'), h('th', null, '版本'), h('th', null, '范围'), h('th', null, '改动'))),
              h('tbody', null, adoptableNotes.map((item, index) => h('tr', { key: index },
                h('td', null, h(Chip, {
                  tone: item.verdict === 'skip' ? 'idle' : (item.verdict === 'using' ? 'ok' : 'warn'),
                }, item.verdict === 'skip' ? '跳过' : (item.verdict === 'using' ? '已在用' : '可采纳'))),
                h('td', { className: 'wbx-mono' }, item.version || '—'),
                h('td', null, item.scope),
                h('td', null, item.text)))))),
          // The one-line reason belongs under the table, not repeated in every row.
          h('p', { className: 'wbx-muted' },
            '此处仅评估 WorkBuddy 网关的更新。DSH 的 CodeArts 服务请在「CodeArts → 更新」中查看。'),
        )
      : null,

    // ================= 安装与回退 =================
    h(Card, {
      title: '安装与回退',
      sub: '由网关自己的更新链执行：下载 → 校验 SHA-256 → 备份 → 停网关 → 替换 → 重启 → 健康检查',
      side: h('div', { className: 'wbx-row' },
        h(Chip, { tone: chain.tone }, chain.label),
        h(Btn, { mini: true, busy: gatewayUpdates.loading, onClick: () => gatewayUpdates.reload() }, '刷新')),
    },
      gatewayUpdates.error ? h(Notice, { tone: 'bad' }, gatewayUpdates.error) : null,
      // Always state which repository the *gateway* will install from. Discovery can
      // be pointed at a fork while the gateway still installs from its own start-time
      // value, and a user who only sees "有新版本" would never know the difference.
      h(Notice, { tone: chain.tone === 'ok' ? 'info' : 'warn' }, chain.detail),

      h('div', { className: 'wbx-update-grid' },
        h(KV, { k: '安装源仓库', v: h('span', { className: 'wbx-mono' }, str(config.updateRepo) || '网关内置默认') }),
        h(KV, { k: '网关更新检查', v: gateway.reported ? (gateway.enabled ? '每日自动' : '仅手动') : '网关未报告' }),
        h(KV, { k: '网关侧最新', v: gateway.latestVersion || '—' }),
        h(KV, { k: '可安装', v: gateway.installEnabled ? '已启用' : '未启用' }),
        h(KV, { k: '可回退', v: gateway.rollbackEnabled ? '已启用' : '未启用' }),
        h(KV, { k: '网关上次检查', v: fmtIso(gateway.lastSuccess) !== '—' ? fmtIso(gateway.lastSuccess) : fmtIso(gateway.lastAttempt) }),
        gateway.lastError
          ? h(KV, { k: '网关上次错误', v: h('span', { style: { color: 'var(--wbx-bad)' } }, gateway.lastError) })
          : null),

      h('div', { className: 'wbx-row' },
        h(Btn, {
          variant: 'primary',
          busy: busy === 'install' || active,
          disabled: available !== true || chain.installable !== true || active,
          // An install has named stages and takes a while: the label keeps saying so.
          busyLabel: active ? `正在安装（${installStateLabel(gateway.state)}）…` : '提交安装请求…',
          title: available !== true
            ? '没有可安装的新版本'
            : (chain.installable !== true ? chain.detail : '让网关下载、校验并安装最新稳定版'),
          onClick: installLatest,
        }, confirmInstall ? '确认安装（重启网关）' : '安装最新版本'),
        confirmInstall
          ? h(Btn, { mini: true, variant: 'quiet', onClick: () => { setConfirmInstall(false); setNotice(null) } }, '取消')
          : null,
        h('span', { className: 'wbx-row-end' }),
        h('span', { className: 'wbx-muted' },
          '数据目录（accounts / usage）不在更新包内，安装不会动账号与用量。')),

      // ---- task progress ----
      gateway.state !== 'idle' || gateway.stateMessage
        ? h('div', { className: 'wbx-stack' },
            h('div', { className: 'wbx-row' },
              h(Pill, { tone: installStateTone(gateway.state) }, installStateLabel(gateway.state)),
              gateway.stateVersion ? h(Chip, null, `目标 ${gateway.stateVersion}`) : null,
              gateway.stateUpdatedAt ? h('span', { className: 'wbx-muted' }, fmtIso(gateway.stateUpdatedAt)) : null),
            gateway.stateMessage
              ? h('p', { className: 'wbx-muted' }, gateway.stateMessage)
              : null,
            installationResult(finishedState, gatewayVersion, currentVersion))
        : null,

      // ---- rollback targets ----
      // "No backups" is a claim that needs a successful read behind it: a gateway
      // that is offline (or a read that failed) must not be described as having
      // retained nothing.
      !backups.data
        ? (backups.error
            ? h(Notice, { tone: 'warn' }, `备份列表读取失败：${backups.error}`)
            : (backups.loading ? h(Skeleton, { rows: 2 }) : null))
        : backupRows.length === 0
          ? h('p', { className: 'wbx-muted' },
              '网关没有保留可回退的备份。保留数量由网关设置 keep_backups 决定（安装成功后才会写入一份备份）。')
          : h('div', { className: 'wbx-stack' },
            h('p', { className: 'wbx-muted' }, `网关保留了 ${fmtInt(backupRows.length)} 份可回退的备份：`),
            h('div', { className: 'wbx-table-wrap' },
              h('table', { className: 'wbx-table' },
                h('thead', null, h('tr', null,
                  h('th', null, '版本'), h('th', null, '时间'), h('th', null, '状态'), h('th', null, '操作'))),
                h('tbody', null, backupRows.map((row, index) => {
                  const item = obj(row)
                  const version = str(item.version) || str(item.name)
                  const complete = item.complete !== false
                  const confirmingRollback = confirmRollback === version && Boolean(version)
                  return h('tr', { key: version || index },
                    h('td', { className: 'wbx-mono' }, version || '—'),
                    h('td', null, fmtIso(item.created_at) !== '—' ? fmtIso(item.created_at) : fmtIso(item.at)),
                    h('td', null,
                      complete
                        ? h(Chip, { tone: 'ok' }, '完整')
                        : h(Chip, { tone: 'warn' }, str(item.reason) || '不完整')),
                    h('td', null,
                      h(Btn, {
                        mini: true,
                        variant: confirmingRollback ? 'danger' : 'quiet',
                        busy: busy === `rollback:${version}`,
                        disabled: !complete || !version || active,
                        title: complete
                          ? (confirmingRollback ? '再点一次确认回退' : `恢复到 ${version}`)
                          : '备份不完整，无法回退',
                        onClick: () => rollbackTo(version),
                      }, confirmingRollback ? '确认回退？' : '回退')))
                })))),
          ),
    ),

    // ================= 更新源 =================
    h(Card, {
      title: '更新源与检查策略',
      sub: '只读取公开的发布信息；失败不会影响对话与账号',
    },
      h('div', { className: 'wbx-update-grid' },
        h(SelectField, {
          label: '来源类型',
          value: sourceType,
          options: [
            { value: 'github', label: 'GitHub 仓库' },
            { value: 'manifest', label: 'JSON 清单 URL' },
            { value: 'file', label: '本地清单文件' },
            { value: 'npm', label: 'npm 包' },
            { value: 'none', label: '不检查' },
          ],
          onChange: setSourceType,
        }),
        h(Field, {
          label: '地址',
          value: sourceValue,
          placeholder: sourceHint,
          disabled: sourceType === 'none',
          onChange: setSourceValue,
        })),
      // The hint is the field's placeholder; a second copy under it would just repeat
      // the same sentence on every visit.
      source.invalid ? h(Notice, { tone: 'warn' }, '更新源地址格式不正确：按上面的示例填写后重新保存。') : null,
      source.isDefault ? h('p', { className: 'wbx-muted' },
        '当前使用维护中的官方仓库。网关自带的 wb_updates.py 在老便携包里仍指向已停用的旧仓库（检查必报 HTTP 404）；本插件启动网关时会用 WB_UPDATE_REPO 指向这里。') : null,

      h(SwitchLine, {
        checked: background === true,
        disabled: busy === 'save-prefs' || background === null,
        onChange: value => {
          setBackground(value)
          void savePreferences({ background: value, source: { type: sourceType, value: sourceValue } }, '自动检查')
        },
      }, '开启每日自动检查（默认关闭；开启后启动补查一次，之后每 24 小时一次）'),

      h('div', { className: 'wbx-row' },
        h(Btn, {
          variant: 'primary',
          mini: true,
          busy: busy === 'save-prefs',
          onClick: () => savePreferences({ background: background === true, source: { type: sourceType, value: sourceValue } }, '更新源'),
        }, '保存更新源'),
        // 立即检查 lives on the version card above; repeating it here would be a second
        // button for one action.
        h('span', { className: 'wbx-row-end' }),
        h('span', { className: 'wbx-muted' },
          `策略：${fmtInt(num(obj(updateData.policy).intervalHours) || 24)} 小时节流 · `
          + `启动预算 ${fmtInt(num(obj(updateData.policy).startupBudget) || 6)} 次/小时 · `
          + `超时 ${fmtInt(num(obj(updateData.policy).timeoutSeconds) || 10)} 秒`)),
    ),

    // ================= 历史 =================
    releases.length > 1
      ? h(Card, { title: '版本历史', sub: `仓库最近 ${fmtInt(releases.length)} 个稳定版` },
          h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '版本'), h('th', null, '发布'), h('th', null, '相对当前'), h('th', null, '说明'))),
              h('tbody', null, releases.map(row => {
                const item = obj(row)
                const version = str(item.version)
                const isCurrent = item.isCurrent === true
                const newer = item.newer === true
                return h('tr', { key: version, className: 'wbx-update-row', 'data-current': isCurrent ? 'true' : 'false' },
                  h('td', { className: 'wbx-mono' }, version),
                  // One marker per row: the relative-state chip below already says
                  // 运行中 for this row, so a second "当前" flag would just repeat it.
                  h('td', null, fmtIso(item.publishedAt)),
                  h('td', null,
                    isCurrent
                      ? h(Chip, { tone: 'ok' }, '运行中')
                      : (newer ? h(Chip, { tone: 'warn' }, '较新') : h(Chip, { tone: 'idle' }, '较早'))),
                  h('td', null,
                    str(item.url)
                      ? h('a', { className: 'wbx-update-link', href: str(item.url), target: '_blank', rel: 'noreferrer' }, '发布页 ↗')
                      : h('span', { className: 'wbx-muted' }, '—')))
              })))),
        )
      : null,

    // ================= 数据备份（v2.2.7+） =================
    dataBackup.data && dataBackup.data.ok === true
      ? (() => {
          const info = dataBackupSummary(dataBackup.data.payload)
          return h(Card, {
            title: '数据备份',
            sub: '账号、网关设置、API Key、用量流水与订阅桥数据的全量 ZIP',
            side: h('div', { className: 'wbx-row' },
              h(Chip, { tone: info.active ? 'accent' : 'ok' }, info.active ? '任务进行中' : '就绪'),
              h(Btn, { mini: true, busy: busy === 'export-backup', onClick: downloadBackup }, '下载导出')),
          },
            h('div', { className: 'wbx-update-grid' },
              h(KV, { k: '阶段', v: str(info.phase) || 'idle' }),
              h(KV, { k: '文件数', v: info.files > 0 ? fmtInt(info.files) : '—' }),
              h(KV, { k: '大小', v: info.bytes > 0 ? `${fmtCompact(info.bytes)} B` : '—' }),
              info.groups.length > 0 ? h(KV, { k: '包含', v: info.groups.join(' · ') }) : null,
              info.id ? h(KV, { k: '备份 ID', v: h('span', { className: 'wbx-mono' }, info.id) }) : null),
            h('p', { className: 'wbx-muted' },
              '备份包里的账号凭证与 API Key 应私下保管；恢复需要在网关原看板的「设置 → 系统与维护」里导入，本面板只负责导出。'),
          )
        })()
      : null,

    // ================= 手动更新说明 =================
    h(Card, { title: '手动更新（网关更新链不可用时）' },
      h('ol', { className: 'wbx-steps' },
        h('li', null, '在发布页下载 ', h('code', null, str(updateData.portableZip) || 'workbuddy2api-hub-vX.Y.Z.zip'), ' 与 ', h('code', null, 'SHA256SUMS'), '。'),
        h('li', null, '先在校验文件里核对压缩包的 SHA-256，不匹配就不要解压。'),
        h('li', null, '在「设置 → 网关进程」里点「停止网关」，再解压覆盖网关目录（保留 ', h('code', null, 'accounts/'), ' 与 ', h('code', null, 'usage/'), ' 不变）。'),
        h('li', null, '回到本页点「启动网关」；版本对不上就点「立即检查」重读一次。')),
      h('p', { className: 'wbx-muted' },
        '本插件不下载、不解压、不覆盖任何文件：安装与回退都由网关自己的 updater 完成，这一步只是网关确实不可用时的兜底。')),
  )
}

/** A one-line verdict once the gateway reports a finished task. */
function installationResult(state, gatewayVersion, discoveredVersion) {
  const text = str(state)
  if (text === 'succeeded') {
    if (gatewayVersion && discoveredVersion && gatewayVersion === discoveredVersion) {
      return h('p', { className: 'wbx-muted' }, `网关心跳已报告 ${gatewayVersion}，更新完成。`)
    }
    return h('p', { className: 'wbx-muted' }, '网关报告安装完成；等心跳刷新后本页会显示新版本。')
  }
  if (text === 'restored' || text === 'rolled_back') return h('p', { className: 'wbx-muted' }, '已恢复到保留的备份版本。')
  if (text === 'failed') return h('p', { className: 'wbx-muted' }, '任务失败：网关会保留原文件或自动回退，详见任务消息与日志页。')
  return null
}
