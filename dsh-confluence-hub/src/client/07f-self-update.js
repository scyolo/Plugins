// ---------------------------------------------------------------------------
// Plugin self-update — updating the dsh-confluence-hub plugin package itself
// (distinct from the Python gateway update in 07a-updates.js).
//
// One shared browser store polls Host GET /plugin-update (purely local status,
// no GitHub requests from polling). It backs every surface:
//   - PluginUpdateCenter          the single shell-owned 插件更新 page for every service
//   - PluginSelfUpdateCard        inside PluginUpdateCenter and official detail section
//   - SelfUpdateOfficialBadge     plugins.detail.badge
//   - SelfUpdateOfficialAction    plugins.detail.actions
//   - SelfUpdateOfficialSection   plugins.detail.section
//   - Sidebar dot & header entry  in 08-shell.js
// ---------------------------------------------------------------------------

const SELF_UPDATE_PKG_NAME = 'dsh-confluence-hub'

const selfUpdateClientState = {
  status: null,
  error: '',
  loading: false,
  checking: false,
  acting: false,
}

const selfUpdateBus = {
  listeners: new Set(),
  timer: null,
  inflight: null,
  subscribers: 0,
  prevActive: false,
  onVisibility: null,
}

const selfUpdateReloadedJobs = new Set()

function selfUpdateEmit() {
  for (const fn of selfUpdateBus.listeners) {
    try { fn(selfUpdateClientState) } catch { /* listener unmounted */ }
  }
}

function selfUpdateMergeStatus(nextStatus) {
  if (nextStatus && typeof nextStatus === 'object') {
    selfUpdateClientState.status = nextStatus
  }
  selfUpdateEmit()
}

function selfUpdateIsJobActive(status) {
  const st = obj(status)
  if (st.jobActive === true) return true
  return Boolean(st.job && st.job.active === true)
}

/** Stable summary for the one global header entry, independent of the active channel. */
function selfUpdateEntryState(status) {
  const st = obj(status)
  const lc = obj(st.lastCheck)
  const latest = str(st.latestVersion || lc.latestVersion)
  const current = str(st.currentVersion)
  if (selfUpdateIsJobActive(st)) {
    return { state: 'active', text: '插件更新中…', tone: 'var(--wbx-warn)', title: '汇流中枢插件正在更新中，点击查看进度' }
  }
  if (st.updateAvailable === true) {
    return {
      state: 'available',
      text: '插件可更新' + (latest ? ' v' + latest : '') + ' →',
      tone: 'var(--wbx-warn)',
      title: '汇流中枢插件有新版本' + (latest ? ' ' + latest : '') + '，点击打开插件更新页',
    }
  }
  if (lc.ok === true) {
    return {
      state: 'current',
      text: '插件更新 · 已是最新',
      tone: 'var(--wbx-ok)',
      title: '汇流中枢插件已是最新版本' + (current ? ' v' + current : '') + '，点击查看插件更新',
    }
  }
  if (lc.ok === false) {
    return {
      state: 'error',
      text: '插件更新 · 检查失败',
      tone: 'var(--wbx-bad)',
      title: '上次检查插件更新失败' + (str(lc.error) ? '：' + str(lc.error) : '') + '，点击打开插件更新页重试',
    }
  }
  return { state: 'idle', text: '插件更新', tone: 'var(--wbx-idle)', title: '打开汇流中枢插件更新页：检查并更新插件本体' }
}

function selfUpdateClearTimer() {
  if (selfUpdateBus.timer) {
    clearTimeout(selfUpdateBus.timer)
    selfUpdateBus.timer = null
  }
}

function selfUpdateSchedule() {
  selfUpdateClearTimer()
  if (selfUpdateBus.subscribers <= 0) return
  const st = selfUpdateClientState.status
  let delay = 45000
  if (selfUpdateIsJobActive(st) || selfUpdateClientState.checking || (st && st.checking)) delay = 1500
  else if (st && st.updateAvailable) delay = 60000
  selfUpdateBus.timer = setTimeout(() => {
    selfUpdateBus.timer = null
    void selfUpdateFetchStatus().catch(() => {})
  }, delay)
}

async function selfUpdateFetchStatus() {
  if (selfUpdateBus.inflight) return selfUpdateBus.inflight
  selfUpdateClientState.loading = true
  selfUpdateEmit()
  selfUpdateBus.inflight = (async () => {
    try {
      const res = await hostFetch('/plugin-update', { headers: { Accept: 'application/json' } })
      const data = obj(res.data)
      const st = data.selfUpdate
      if (data.ok !== false && st && typeof st === 'object') {
        const wasActive = selfUpdateBus.prevActive
        const nowActive = selfUpdateIsJobActive(st)
        selfUpdateBus.prevActive = nowActive
        selfUpdateClientState.status = st
        selfUpdateClientState.error = ''
        // When a watched update finishes cleanly and just completed, load the
        // freshly served client bundle once so the UI matches the new host code.
        const job = obj(st.job)
        if (wasActive && !nowActive && job.stage === 'done' && job.id
            && job.finishedAt && Date.now() - Number(job.finishedAt) < 120000
            && !selfUpdateReloadedJobs.has(job.id)) {
          selfUpdateReloadedJobs.add(job.id)
          setTimeout(() => {
            try { window.location.reload() } catch { /* ignore */ }
          }, 2200)
        }
      } else {
        selfUpdateClientState.error = str(data.error) || '读取插件更新状态失败'
      }
    } catch (error) {
      selfUpdateClientState.error = errText(error)
    } finally {
      selfUpdateClientState.loading = false
      selfUpdateBus.inflight = null
      selfUpdateEmit()
      selfUpdateSchedule()
    }
  })()
  return selfUpdateBus.inflight
}

function selfUpdateAttachSubscriber() {
  selfUpdateBus.subscribers += 1
  if (selfUpdateBus.subscribers === 1) {
    void selfUpdateFetchStatus().catch(() => {})
    if (typeof document !== 'undefined' && !selfUpdateBus.onVisibility) {
      selfUpdateBus.onVisibility = () => {
        if (document.visibilityState === 'visible') void selfUpdateFetchStatus().catch(() => {})
      }
      document.addEventListener('visibilitychange', selfUpdateBus.onVisibility)
    }
  } else {
    selfUpdateSchedule()
  }
  return () => {
    selfUpdateBus.subscribers = Math.max(0, selfUpdateBus.subscribers - 1)
    if (selfUpdateBus.subscribers === 0) {
      selfUpdateClearTimer()
      if (selfUpdateBus.onVisibility && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', selfUpdateBus.onVisibility)
        selfUpdateBus.onVisibility = null
      }
    }
  }
}

function useSelfUpdate() {
  const [snap, setSnap] = useState(selfUpdateClientState)
  useEffect(() => {
    const listener = next => setSnap(Object.assign({}, next))
    selfUpdateBus.listeners.add(listener)
    setSnap(Object.assign({}, selfUpdateClientState))
    const detach = selfUpdateAttachSubscriber()
    return () => {
      selfUpdateBus.listeners.delete(listener)
      detach()
    }
  }, [])
  return {
    status: snap.status,
    error: snap.error,
    loading: snap.loading,
    checking: snap.checking || Boolean(snap.status && snap.status.checking),
    acting: snap.acting,
    reload: selfUpdateFetchStatus,
    checkNow: selfUpdateRunCheck,
    install: selfUpdateRunInstall,
    saveAutoCheck: selfUpdateSaveAutoCheck,
    subscribeMarket: selfUpdateSubscribeMarket,
  }
}

async function selfUpdateRunCheck() {
  if (selfUpdateClientState.checking) return { ok: false, error: '正在检查中' }
  selfUpdateClientState.checking = true
  selfUpdateEmit()
  try {
    const res = await postJson('/plugin-update/check', { force: true })
    const data = obj(res.data)
    selfUpdateMergeStatus(data.selfUpdate)
    const check = obj(data.check)
    return {
      ok: data.ok !== false && check.ok !== false,
      error: str(check.error || data.error || ''),
      check,
      selfUpdate: obj(data.selfUpdate),
    }
  } catch (error) {
    return { ok: false, error: errText(error) }
  } finally {
    selfUpdateClientState.checking = false
    selfUpdateEmit()
    selfUpdateSchedule()
  }
}

async function selfUpdateRunInstall(method, allowSameVersion) {
  if (selfUpdateClientState.acting) return { ok: false, error: '操作正在提交，请稍候' }
  selfUpdateClientState.acting = true
  selfUpdateEmit()
  try {
    const res = await postJson('/plugin-update/install', {
      method: str(method) || 'auto',
      allowSameVersion: allowSameVersion === true,
    })
    const data = obj(res.data)
    selfUpdateMergeStatus(data.selfUpdate)
    const started = data.ok === true && data.started === true
    if (started) selfUpdateBus.prevActive = true
    return {
      ok: started,
      error: str(data.error || ''),
      code: str(data.code || ''),
    }
  } catch (error) {
    return { ok: false, error: errText(error) }
  } finally {
    selfUpdateClientState.acting = false
    selfUpdateEmit()
    selfUpdateSchedule()
  }
}

async function selfUpdateSaveAutoCheck(autoCheck) {
  const res = await postJson('/plugin-update/preferences', { autoCheck: autoCheck === true })
  const data = obj(res.data)
  selfUpdateMergeStatus(data.selfUpdate)
  return data
}

async function selfUpdateSubscribeMarket() {
  const res = await postJson('/plugin-update/market', {})
  const data = obj(res.data)
  selfUpdateMergeStatus(data.selfUpdate)
  const market = obj(data.market)
  return {
    ok: market.ok === true,
    error: str(market.error || data.error || ''),
    added: market.added === true,
    already: market.already === true,
  }
}

function selfUpdateSafeUrl(value) {
  const text = str(value).trim()
  if (/^https:\/\/([a-z0-9-]+\.)*(github\.com|githubusercontent\.com)(\/|$)/i.test(text)) return text
  return ''
}

function selfUpdateTheme() {
  try {
    const bodyBg = window.getComputedStyle(document.body).backgroundColor || ''
    const m = bodyBg.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i)
    if (m) {
      const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])
      return lum < 128 ? 'dark' : 'light'
    }
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark'
  } catch { /* fallback light */ }
  return 'light'
}

function selfUpdateStageLabel(stage) {
  const map = {
    queued: '排队中',
    removing: '正在卸载旧版本插件',
    installing: '正在安装新版本插件',
    restoring: '安装未成功，正在自动回滚',
    done: '插件更新完成',
    failed: '插件更新失败',
  }
  return map[str(stage)] || str(stage) || '处理中'
}

function selfUpdateStepLabel(step) {
  const map = {
    preparing: '准备安装包与依赖信息',
    'remove-old': '移除旧版本插件包（不影响账号与配置）',
    'install-new': '安装新版本插件包',
    'install-replace': '替换插件包文件',
    'native-update': '通过官方插件管理器更新 Git 源',
    'restore-old': '恢复原版本插件包',
    'recover-interrupted': '恢复上次中断的安装',
    'final-rescue': '恢复插件依赖记录',
  }
  return map[str(step)] || str(step)
}

function selfUpdateAttemptStatusText(status) {
  const map = { active: '进行中', pending: '待尝试', ok: '成功', failed: '未成功', skipped: '已跳过' }
  return map[str(status)] || str(status) || ''
}

function selfUpdateFmtTime(value) {
  const raw = str(value)
  if (!raw) return ''
  try {
    const d = new Date(raw)
    if (Number.isNaN(d.getTime())) return raw
    return d.toLocaleString()
  } catch {
    return raw
  }
}

function selfUpdateIsSubjectPlugin(props) {
  const subject = obj(props && props.subject)
  const pkg = obj(subject.pkg)
  const row = obj(subject.row)
  return pkg.name === SELF_UPDATE_PKG_NAME || row.moduleName === SELF_UPDATE_PKG_NAME
}

function selfUpdateOfficialButtonStyle(primary) {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 30,
    padding: '0 12px',
    borderRadius: 'var(--dsw-radius-md, 6px)',
    fontSize: 12.5,
    fontWeight: 500,
    lineHeight: 1.4,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    border: primary ? '0.5px solid transparent' : '0.5px solid var(--dsw-alias-border-l4, #d0d5dd)',
    background: primary ? 'var(--dsw-alias-button-primary-fill, #4f46e5)' : 'var(--dsw-alias-bg-layer-2, #ffffff)',
    color: primary ? 'var(--dsw-alias-label-primary-foreground, #ffffff)' : 'var(--dsw-alias-label-primary, #111111)',
  }
}

// ---------------------------------------------------------------------------
// Full self-update card (used in PluginUpdateCenter and official plugins.detail.section)
// ---------------------------------------------------------------------------
function PluginSelfUpdateCard(props) {
  const p = props || {}
  const su = useSelfUpdate()
  const st = obj(su.status)
  const lc = obj(st.lastCheck)
  const job = obj(st.job)
  const market = obj(st.market)
  const [notice, setNotice] = useState(null)
  const [confirmKind, setConfirmKind] = useState('')
  const [method, setMethod] = useState('auto')
  const [marketBusy, setMarketBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const currentVersion = str(st.currentVersion)
  const latestVersion = str(lc.latestVersion || st.latestVersion)
  const jobActive = selfUpdateIsJobActive(st)
  const updateAvailable = st.updateAvailable === true
  const targetVersion = latestVersion || currentVersion
  const hasJobDone = job.stage === 'done'
  const hasJobFailed = job.stage === 'failed'
  const theme = selfUpdateTheme()
  const releaseHref = selfUpdateSafeUrl(lc.releaseUrl || st.releaseUrlBase)
  const attempts = arr(job.attempts)

  useEffect(() => {
    if (!jobActive && confirmKind === 'install' && updateAvailable === false && currentVersion === str(job.toVersion)) {
      setConfirmKind('')
    }
  }, [jobActive, updateAvailable, currentVersion, job.toVersion, confirmKind])

  async function doCheck() {
    setNotice(null)
    const r = await su.checkNow()
    if (!r.ok) {
      setNotice({ tone: 'warn', text: r.error || '检查插件更新失败，请稍后重试。' })
      return
    }
    const stNext = obj(r.selfUpdate)
    const remoteV = str(stNext.latestVersion || obj(stNext.lastCheck).latestVersion)
    if (stNext.updateAvailable) {
      setNotice({ tone: 'ok', text: '发现新版本' + (remoteV ? ' v' + remoteV : '') + '，点击下方「一键更新」即可升级。' })
    } else {
      setNotice({ tone: 'ok', text: '检查完成：当前已是最新版本' + (currentVersion ? ' v' + currentVersion : '') + '。' })
    }
  }

  async function doInstall(kind, allowSame) {
    setNotice(null)
    setConfirmKind('')
    const r = await su.install(kind || method, allowSame)
    if (!r.ok) {
      setNotice({ tone: 'bad', text: '无法启动插件更新：' + (r.error || r.code || '未知原因') })
    } else {
      setNotice({ tone: 'info', text: '已开始更新插件，进度见下方任务状态；更新过程中插件会自动重载。' })
    }
  }

  async function doAutoCheck(checked) {
    setNotice(null)
    try {
      await su.saveAutoCheck(checked)
    } catch (error) {
      setNotice({ tone: 'bad', text: '保存自动检查设置失败：' + errText(error) })
    }
  }

  async function doSubscribeMarket() {
    setMarketBusy(true)
    setNotice(null)
    try {
      const r = await su.subscribeMarket()
      if (!r.ok) setNotice({ tone: 'warn', text: r.error || '订阅官方索引未成功' })
      else setNotice({ tone: 'ok', text: r.already ? '已在官方「发现」页索引列表中。' : '已加入官方「发现」页插件索引，可在「设置 → 插件 → 发现」中查看。' })
    } catch (error) {
      setNotice({ tone: 'bad', text: '加入官方索引失败：' + errText(error) })
    } finally {
      setMarketBusy(false)
    }
  }

  async function copyIndexUrl() {
    const url = str(st.indexUrl)
    if (!url) return
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(url)
      else throw new Error('clipboard unavailable')
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setNotice({ tone: 'info', text: '索引地址：' + url })
    }
  }

  const pillTone = jobActive ? 'accent' : updateAvailable ? 'warn' : (lc.ok === true ? 'ok' : (lc.ok === false ? 'warn' : 'idle'))
  const pillText = jobActive ? '更新进行中' : updateAvailable ? ('可更新 v' + (latestVersion || targetVersion)) : (lc.ok === true ? '已是最新' : (lc.ok === false ? '检查失败' : '尚未检查'))
  const notesText = str(lc.notes)
  const publishedText = selfUpdateFmtTime(lc.publishedAt)

  const migrateConfirmLabel = '确认切换并安装 v' + (latestVersion || currentVersion || '最新')
  const migrateIdleLabel = '切换为 GitHub 在线托管源'
  const migrateHintConfirm = '将从 GitHub 下载最新安装包覆盖当前在线源（本地源码目录保留不删）。确认后插件会自动重载，之后可在「设置 → 插件」或本卡片一键更新后续版本。'
  const migrateHintIdle = '点上方按钮即可立即拉取 GitHub 最新版本。当前是本地目录链接（link）安装：如果你在本机开发调试源码，可保留 link 模式只点「立即检查」；点「切换为 GitHub 在线托管源」则会切换成与普通用户一致的在线安装（本地源码目录不会被删除）。'
  const migrateBox = (!jobActive && !updateAvailable && st.canMigrateSource && st.removable !== false)
    ? h('div', { style: { padding: '10px 12px', borderRadius: 8, border: '1px solid var(--wbx-border)' } },
        h('div', { className: 'wbx-stack', style: { gap: 8 } },
          h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
            confirmKind === 'migrate'
              ? h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 8 } },
                  h(Btn, { variant: 'primary', busy: su.acting, onClick: () => doInstall('auto', true) }, migrateConfirmLabel),
                  h(Btn, { variant: 'quiet', disabled: su.acting, onClick: () => setConfirmKind('') }, '取消'))
              : h(Btn, { variant: 'primary', disabled: jobActive, onClick: () => { setNotice(null); setConfirmKind('migrate') } }, migrateIdleLabel),
            h(Btn, { variant: 'quiet', busy: su.checking, disabled: jobActive, onClick: doCheck }, '立即检查 GitHub 更新')),
          h('p', { className: 'wbx-muted', style: { margin: 0, fontSize: 12 } }, confirmKind === 'migrate' ? migrateHintConfirm : migrateHintIdle)))
    : null

  return h('div', {
    className: 'wbx-root',
    'data-wbx-theme': theme,
    'data-self-update-card': '1',
    style: { color: 'var(--wbx-text)', background: 'transparent', fontSize: 13, lineHeight: 1.55 },
  },
    h(Style, null),
    h(Card, {
      title: '汇流中枢插件本体更新',
      sub: 'GitHub · ' + str(st.repo || 'scyolo/Plugins'),
      side: h('div', { className: 'wbx-row' },
        h(Pill, { tone: pillTone }, pillText),
        h(Btn, { mini: true, variant: 'quiet', busy: su.checking, disabled: jobActive, onClick: doCheck }, '检查更新')),
    },
      h('div', { className: 'wbx-stack', style: { gap: 10 } },
        notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
        su.error ? h(Notice, { tone: 'warn' }, '状态连接提示：' + su.error + '（正在自动重连）') : null,

        h(VersionPair, {
          currentLabel: '当前插件版本',
          current: currentVersion || '—',
          currentTone: 'idle',
          next: latestVersion || '',
          nextLabel: 'GitHub 最新版本',
          nextTone: updateAvailable ? 'warn' : 'accent',
          nextTitle: publishedText ? ('发布于 ' + publishedText) : undefined,
        }),

        h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 8 } },
          h('span', { className: 'wbx-muted' }, '安装方式：' + str(st.installLabel || st.installKind || '未知')),
          st.canMigrateSource ? h(Chip, { tone: 'info' }, '本地链接模式') : null,
          lc.shortCommit ? h('span', { className: 'wbx-muted' }, '远端提交 ' + str(lc.shortCommit)) : null),

        migrateBox,

        jobActive
          ? h('div', { className: 'wbx-stack' },
              h(Notice, { tone: 'info' },
                selfUpdateStageLabel(job.stage) + ' · v' + str(job.fromVersion) + ' → v' + str(job.toVersion)
                + (selfUpdateStepLabel(job.step) ? ('（' + selfUpdateStepLabel(job.step) + '）') : '')),
              h('p', { className: 'wbx-muted', style: { margin: 0 } },
                '正在替换插件并重新加载界面，面板短暂断开或按钮暂时无响应属于正常现象，请勿关闭或重复点击。若新版本安装失败会自动回滚到原版本。'),
              attempts.length > 0
                ? h('div', { className: 'wbx-muted', style: { fontSize: 12 } },
                    attempts.map((a, i) => h('div', { key: String(obj(a).index === undefined ? i : a.index) },
                      '方式 ' + (num(obj(a).index) + 1) + '：' + (a.specKind === 'tarball' ? 'Release 安装包 (.tgz)' : 'Git 固定提交') + ' — ' + selfUpdateAttemptStatusText(a.status))))
                : null)
          : null,

        !jobActive && hasJobDone
          ? h(Notice, { tone: 'ok' },
              h('div', { className: 'wbx-stack' },
                h('div', null, str(job.message) || ('插件已更新到 v' + str(job.toVersion || currentVersion) + '。')),
                h('div', { className: 'wbx-row' },
                  h(Btn, { mini: true, variant: 'primary', onClick: () => { try { window.location.reload() } catch {} } }, '刷新页面加载新版界面'),
                  h('span', { className: 'wbx-muted' }, '账号、令牌与配置保存在数据目录，不受插件更新影响。'))))
          : null,

        !jobActive && hasJobFailed
          ? h('div', { className: 'wbx-stack' },
              h(Notice, { tone: 'bad' },
                (job.message ? (str(job.message) + ' ') : '') + (job.error ? str(job.error) : '插件更新未完成')
                + (job.restored === true ? '（已自动回滚到原版本，当前仍可正常使用。）' : '')),
              job.diagnostic
                ? h('details', null,
                    h('summary', { className: 'wbx-muted', style: { cursor: 'pointer', fontSize: 12 } }, '查看失败诊断详情'),
                    h('pre', { className: 'wbx-update-notes', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 200, overflow: 'auto' } }, str(job.diagnostic)))
                : null)
          : null,

        lc.ok === false && lc.error
          ? h(Notice, { tone: 'warn' },
              h('div', { className: 'wbx-stack', style: { gap: 6 } },
                h('div', null, '上次检查更新未获取到远端版本：' + str(lc.error)),
                h('div', { className: 'wbx-row', style: { gap: 8 } },
                  h(Btn, { mini: true, variant: 'quiet', busy: su.checking, onClick: doCheck }, '重新检查更新'))))
          : null,

        !jobActive && updateAvailable
          ? h('div', { className: 'wbx-stack' },
              h('p', { className: 'wbx-update-headline', style: { margin: 0 } },
                st.commitNewer
                  ? ('同一版本号下有新的提交 ' + str(lc.shortCommit) + '，可点击更新同步到最新代码。')
                  : ('发现新版本 v' + latestVersion + '（当前 v' + (currentVersion || '?') + '），点击下方按钮即可直接更新。')),
              notesText
                ? h('pre', { className: 'wbx-update-notes', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 220, overflow: 'auto' } }, notesText.slice(0, 3000))
                : null,
              h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 10 } },
                releaseHref ? h('a', { className: 'wbx-update-link', href: releaseHref, target: '_blank', rel: 'noreferrer' }, '查看 GitHub 发布页 ↗') : null,
                publishedText ? h('span', { className: 'wbx-muted' }, '发布于 ' + publishedText) : null),
              confirmKind === 'install'
                ? h(Notice, { tone: 'info' },
                    h('div', { className: 'wbx-stack' },
                      h('div', null, '确认将汇流中枢插件从 v' + currentVersion + ' 更新到 v' + targetVersion + ' 吗？更新会自动下载并替换插件、保留全部账号与配置；失败自动回滚。'),
                      h('div', { className: 'wbx-row' },
                        h(Btn, { mini: true, variant: 'primary', busy: su.acting, onClick: () => doInstall(method, st.commitNewer === true) }, st.commitNewer && !st.versionNewer ? '确认更新到最新提交' : '确认更新到 v' + targetVersion),
                        h(Btn, { mini: true, variant: 'quiet', disabled: su.acting, onClick: () => setConfirmKind('') }, '取消'))))
                : h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 8 } },
                    h(Btn, {
                      variant: 'primary',
                      disabled: jobActive || st.removable === false,
                      onClick: () => { setNotice(null); setConfirmKind('install') },
                    }, st.commitNewer && !st.versionNewer ? '更新到最新提交' : ('一键更新到 v' + targetVersion)),
                    h('select', {
                      className: 'wbx-select wbx-select--mini',
                      value: method,
                      'aria-label': '更新安装源方式',
                      onChange: e => setMethod(e.target.value),
                    },
                      h('option', { value: 'auto' }, '自动（优先 Release 包）'),
                      h('option', { value: 'tarball' }, 'Release 安装包 (.tgz)'),
                      h('option', { value: 'git' }, 'Git 固定提交源')),
                    st.nativeUpdatable ? h(Chip, { tone: 'ok' }, '支持官方源更新') : null),
              st.removable === false
                ? h(Notice, { tone: 'warn' }, '当前安装方式被插件管理器标记为不可移除，请在官方插件管理页面手动更新。')
                : null)
          : null,

        !jobActive && !updateAvailable
          ? h('p', { className: 'wbx-muted', style: { margin: 0 } },
              lc.ok === true
                ? '当前已是最新版本 v' + currentVersion + (st.canMigrateSource ? '（本地 link 模式）' : '') + '。' + (lc.checkedAt ? (' 上次检查：' + selfUpdateFmtTime(lc.checkedAt)) : '')
                : '点击「立即检查 GitHub 更新」可重新查询最新版本；查询成功后如有新版本会自动显示「一键更新」按钮。')
          : null,

        h('div', { style: { borderTop: '1px solid var(--wbx-border)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 8 } },
          h(SwitchLine, { checked: st.autoCheck !== false, onChange: doAutoCheck }, '自动检查插件更新（启动后及每 6 小时检查一次 GitHub，只提示不自动安装）'),
          market.available
            ? h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 8 } },
                market.officialSubscribed
                  ? h(Chip, { tone: 'ok' }, '已加入官方「发现」页索引')
                  : h(Btn, { mini: true, variant: 'quiet', busy: marketBusy, onClick: doSubscribeMarket }, '加入官方「发现」页索引'),
                h('span', { className: 'wbx-muted', style: { fontSize: 12 } }, '也可在 DSH「设置 → 插件 → 发现」中浏览与更新本插件'))
            : null,
          !p.compact
            ? h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 6 } },
                h('span', { className: 'wbx-muted', style: { fontSize: 11.5 } }, '更新索引：' + str(st.indexUrl || '')),
                st.indexUrl ? h('button', {
                  type: 'button',
                  className: 'wbx-link-btn',
                  style: { fontSize: 11.5, background: 'none', border: 'none', padding: 0, cursor: 'pointer' },
                  onClick: copyIndexUrl,
                }, copied ? '已复制' : '复制') : null)
            : null),
      )),
  )
}

// ---------------------------------------------------------------------------
// The one shell-owned plugin update page. It is shared by every channel, because
// all of them run the same dsh-confluence-hub package. Channel update tabs only
// cover their own runtime (WorkBuddy gateway / CodeArts runtime).
// ---------------------------------------------------------------------------
function PluginUpdateCenter(props) {
  const p = props || {}
  return h('div', { className: 'wbx-stack', 'data-plugin-update-center': '1' },
    h('div', { className: 'wbx-page-head' },
      h('div', { className: 'wbx-page-head-text' },
        h('h2', { className: 'wbx-page-title' }, '插件更新'),
        h('p', { className: 'wbx-page-sub' }, '汇流中枢插件本体在所有渠道中共用同一份安装：在这里检查并更新一次，WorkBuddy、CodeArts 与各模型渠道都会一起生效。')),
      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, variant: 'quiet', onClick: () => { if (typeof p.onBack === 'function') p.onBack() } }, '← 返回'))),
    h(PluginSelfUpdateCard, null),
  )
}

// ---------------------------------------------------------------------------
// Official DSH Plugin Manager detail slots (subject filter).
// ---------------------------------------------------------------------------
function SelfUpdateOfficialBadge(props) {
  const su = useSelfUpdate()
  if (!selfUpdateIsSubjectPlugin(props)) return null
  const st = obj(su.status)
  const jobActive = selfUpdateIsJobActive(st)
  if (!jobActive && !st.updateAvailable) return null
  const latest = str(st.latestVersion || obj(st.lastCheck).latestVersion)
  return h('span', {
    title: jobActive ? '汇流中枢插件正在更新中' : (st.commitNewer && !st.versionNewer ? '有新代码提交，可一键同步更新' : ('发现新版本 ' + latest + '，可在右侧按钮或下方区块一键更新')),
    style: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 4,
      padding: '1px 8px',
      borderRadius: 999,
      fontSize: 11.5,
      fontWeight: 600,
      lineHeight: '18px',
      verticalAlign: 'middle',
      background: jobActive ? 'color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent)' : 'var(--dsw-alias-state-warn-tertiary)',
      color: jobActive ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary))',
    },
  }, jobActive ? '插件更新中…' : (st.commitNewer && !st.versionNewer ? '插件代码有更新' : ('插件可更新 v' + (latest || ''))))
}

function SelfUpdateOfficialAction(props) {
  const su = useSelfUpdate()
  const [confirm, setConfirm] = useState(false)
  const [localErr, setLocalErr] = useState('')
  if (!selfUpdateIsSubjectPlugin(props)) return null
  const st = obj(su.status)
  const jobActive = selfUpdateIsJobActive(st)
  const updateAvailable = st.updateAvailable === true
  const latest = str(st.latestVersion || obj(st.lastCheck).latestVersion)

  async function doInstallNow() {
    setLocalErr('')
    setConfirm(false)
    const r = await su.install('auto', st.commitNewer === true)
    if (!r.ok) setLocalErr(r.error || '启动更新失败')
  }

  async function doCheckNow() {
    setLocalErr('')
    const r = await su.checkNow()
    if (!r.ok) setLocalErr(r.error || '检查失败')
  }

  const wrapStyle = { display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }
  const errStyle = { fontSize: 12, color: 'var(--dsw-alias-state-error-primary, #d92d20)', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

  if (jobActive) {
    return h('div', { style: wrapStyle },
      h('button', { type: 'button', disabled: true, style: Object.assign({}, selfUpdateOfficialButtonStyle(false), { opacity: 0.6, cursor: 'default' }) }, '插件更新中…'))
  }
  if (confirm && updateAvailable) {
    return h('div', { style: wrapStyle },
      h('button', { type: 'button', disabled: su.acting, style: selfUpdateOfficialButtonStyle(true), onClick: doInstallNow }, st.commitNewer && !st.versionNewer ? '确认同步最新代码' : '确认更新到 v' + latest),
      h('button', { type: 'button', disabled: su.acting, style: selfUpdateOfficialButtonStyle(false), onClick: () => setConfirm(false) }, '取消'))
  }
  return h('div', { style: wrapStyle },
    updateAvailable
      ? h('button', {
          type: 'button',
          disabled: st.removable === false,
          style: Object.assign({}, selfUpdateOfficialButtonStyle(true), st.removable === false ? { opacity: 0.5, cursor: 'not-allowed' } : {}),
          title: '将汇流中枢插件从 v' + str(st.currentVersion) + ' 更新到 v' + latest,
          onClick: () => { setLocalErr(''); setConfirm(true) },
        }, st.commitNewer && !st.versionNewer ? '更新插件到最新代码' : ('更新插件到 v' + latest))
      : h('button', {
          type: 'button',
          disabled: su.checking,
          style: Object.assign({}, selfUpdateOfficialButtonStyle(false), su.checking ? { opacity: 0.6 } : {}),
          title: '检查汇流中枢插件是否有新版本',
          onClick: doCheckNow,
        }, su.checking ? '检查中…' : (st.currentVersion ? ('插件 v' + str(st.currentVersion) + ' · 检查更新') : '检查插件更新')),
    updateAvailable
      ? h('button', {
          type: 'button',
          disabled: su.checking,
          style: selfUpdateOfficialButtonStyle(false),
          onClick: doCheckNow,
        }, '重新检查')
      : null,
    localErr ? h('span', { style: errStyle, title: localErr }, localErr) : null)
}

function SelfUpdateOfficialSection(props) {
  if (!selfUpdateIsSubjectPlugin(props)) return null
  return h('div', { style: { marginTop: 12, marginBottom: 4 } }, h(PluginSelfUpdateCard, { compact: false }))
}

function registerSelfUpdateSlots(ctx) {
  const items = [
    { name: 'plugins.detail.badge', id: 'confluence-hub.self-update-badge', order: 20, component: SelfUpdateOfficialBadge },
    { name: 'plugins.detail.actions', id: 'confluence-hub.self-update-action', order: 20, component: SelfUpdateOfficialAction },
    { name: 'plugins.detail.section', id: 'confluence-hub.self-update-section', order: 20, component: SelfUpdateOfficialSection },
  ]
  for (const item of items) {
    try {
      ctx.slots.inject(item.name, () => ctx.slots.register(
        { name: item.name, id: item.id, order: item.order },
        item.component,
      ))
    } catch { /* older host without this detail slot */ }
  }
}
