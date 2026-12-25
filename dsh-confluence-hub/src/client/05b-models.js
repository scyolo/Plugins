// ---------------------------------------------------------------------------
// 模型倍率 — what each exit charges, and what just changed
//
// The upstream moves multipliers whenever it likes, and the same model id can cost
// different things on 国内版 and 国际版. Two questions follow, and this panel answers
// both side by side instead of making the reader toggle between exits:
//
//   1. 现在多少钱  — every model's multiplier, per exit, with the two exits paired
//                    by id so a discrepancy is one row rather than a memory test;
//   2. 刚刚变了什么 — a refresh re-reads both exits, diffs against the last reading
//                    (kept by the Host, so it survives a page reload) and lists
//                    added / removed / re-priced models.
//
// It never writes a price. `/v1/models` is a read; the only mutating call is
// `/catalog/refresh`, which asks the gateway to re-pull its own catalogue from
// upstream — the same button the 网关 page already has.
// ---------------------------------------------------------------------------

/** Format a parsed multiplier the way the badge does, or '—'. */
function multiplierText(value) {
  if (value === null || value === undefined) return '—'
  const number = num(value)
  if (!Number.isFinite(number)) return '—'
  return number === 0 ? '免费' : `${number.toFixed(2)}x`
}

/** How a comparison row should read at a glance. */
function multiplierVerdict(row) {
  const r = obj(row)
  switch (str(r.verdict)) {
    case 'differs': return { tone: 'warn', label: '两版不同' }
    case 'cn-only': return { tone: 'idle', label: '仅国内版' }
    case 'intl-only': return { tone: 'idle', label: '仅国际版' }
    case 'unknown': return { tone: 'bad', label: '倍率未解析' }
    default: return { tone: 'ok', label: '一致' }
  }
}

/** The small "N 分钟前" line under a snapshot stamp. */
function snapshotAge(fetchedAt) {
  const stamp = str(fetchedAt)
  if (!stamp) return '尚未读取'
  return fmtIso(stamp)
}

/** Keep realm-specific backend descriptions instead of merging their releases. */
function releaseDescription(row) {
  const descriptions = obj(row.descriptions)
  const cn = str(descriptions.cn)
  const intl = str(descriptions.intl)
  if (cn && intl && cn !== intl) return `国内版：${cn}；国际版：${intl}`
  return cn || intl
}

/** A dated backend release is not a new WorkBuddy request id. */
function modelReleaseBadge(release) {
  const version = str(release)
  if (!version) return null
  return h('div', { className: 'wbx-muted' },
    version === '1214'
      ? '目录标注后端 1214'
      : `目录文案写 ${version}（非指纹证明）`)
}

function ModelsModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [filter, setFilter] = React.useState('')
  const [onlyDiff, setOnlyDiff] = React.useState(false)

  // GET reads the snapshot the Host already has (no network). The first mount does
  // one POST so a fresh install is not blank; after that the page only re-reads
  // when asked, because each POST may hit the gateway's 30s catalogue cooldown.
  // Poll the Host snapshot. This is a *local* read (`GET /models`), so it costs the
  // gateway nothing and never touches upstream; it exists so that when another tab,
  // another person, or the Host's own background check re-reads the catalogue, this
  // page picks the change up without the user pressing anything.
  const state = useLoader(fetchModels, [], pollMs * 4)
  const [readings, setReadings] = React.useState([])

  const data = obj(state.data)
  const cn = obj(data.cn)
  const intl = obj(data.intl)
  const compare = obj(data.compare)
  const rows = arr(compare.rows)
  const totals = obj(compare.totals)
  const history = arr(data.changes)
  const watcher = obj(data.watcher)
  /** Raw upstream truth: real price after promotions, and the promotions themselves. */
  const upstream = obj(data.upstream)
  const upRealms = obj(upstream.realms)
  const upIntl = obj(upRealms.intl)
  const upCn = obj(upRealms.cn)
  const promotions = arr(upstream.promotions)
  const tierPairs = arr(upstream.pairs)

  /**
   * A lookup from model id → upstream truth row.
   *
   * `upstream.realms.<realm>.models` already carries both numbers (the gateway's
   * published value and the upstream's real one) plus whether they disagree, so
   * the table below can show the truth without re-deriving it.
   */
  const upstreamById = React.useMemo(() => {
    const map = new Map()
    for (const realm of ['intl', 'cn']) {
      const block = obj(upRealms[realm])
      for (const row of arr(block.models)) {
        const item = obj(row)
        if (!map.has(str(item.id))) map.set(str(item.id), { ...item, realm })
      }
    }
    return map
  }, [upRealms])

  const upstreamByRealmId = React.useMemo(() => {
    const map = new Map()
    for (const realm of ['intl', 'cn']) {
      for (const row of arr(obj(upRealms[realm]).models)) {
        const item = obj(row)
        map.set(`${realm}:${str(item.id)}`, item)
      }
    }
    return map
  }, [upRealms])

  const flashEvidence = React.useMemo(() => {
    const result = { cn: null, intl: null }
    for (const realm of ['cn', 'intl']) {
      const row = rows.find(item => str(item.id) === 'deepseek-v4.1-flash')
      const model = obj(upRealms[realm]).models?.find(item => str(obj(item).id) === 'deepseek-v4.1-flash')
      const release = str(obj(model).backendRelease)
      const credits = realm === 'cn' ? row?.cnCredits : row?.intlCredits
      if (model || credits) result[realm] = { release, credits: str(credits), model: obj(model) }
    }
    return result
  }, [rows, upRealms])

  /** Only active promotions belong in the "running" table. */
  const activePromotions = React.useMemo(
    () => promotions.filter(item => obj(item).active === true),
    [promotions],
  )

  const hasSnapshot = str(cn.fetchedAt) || str(intl.fetchedAt)

  // The snapshot is empty on a fresh install, so seed it once with a real read.
  // `POST` (not the gateway's refresh) is deliberate: it only reads the catalogue
  // the gateway already has, so opening the tab never touches upstream.
  React.useEffect(() => {
    if (hasSnapshot || busy) return
    void takeReading(false, true)
  }, [hasSnapshot])

  /**
   * Read both exits.
   *
   * `refresh` also asks the gateway to re-pull from upstream. That call is rate
   * limited (30s per exit), and the gateway answers ok:false with a reason when it
   * declines — surfaced as a note, not an error, because the reading still
   * succeeds either way.
   */
  async function takeReading(refresh, silent) {
    setBusy(refresh ? 'refresh' : 'read')
    if (!silent) setNotice(null)
    try {
      const payload = await readModels({ realm: 'both', refresh: refresh === true })
      setReadings(arr(payload.readings))
      await state.reload()
      if (silent) return
      const notes = []
      for (const item of arr(payload.readings)) {
        const reading = obj(item)
        const name = reading.realm === 'intl' ? '国际版' : '国内版'
        if (!reading.ok) {
          notes.push(`${name}读取失败：${str(reading.error) || '未知错误'}`)
          continue
        }
        if (reading.first === true) {
          notes.push(`${name}首次读取 ${fmtInt(reading.count)} 个模型`)
        } else {
          const moved = num(reading.changed) + num(reading.added) + num(reading.removed)
          notes.push(moved > 0
            ? `${name}：变价 ${fmtInt(reading.changed)} · 新增 ${fmtInt(reading.added)} · 下线 ${fmtInt(reading.removed)}`
            : `${name}：倍率无变化`)
        }
        if (str(reading.refreshNote)) notes.push(`${name} ${str(reading.refreshNote)}`)
      }
      setNotice({
        tone: arr(payload.readings).every(item => obj(item).ok === true) ? 'ok' : 'warn',
        text: notes.join('；') || '已读取',
      })
    } catch (error) {
      if (!silent) setNotice({ tone: 'bad', text: `读取模型倍率失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  const visibleRows = React.useMemo(() => {
    const needle = filter.trim().toLowerCase()
    return rows.filter(row => {
      const item = obj(row)
      if (onlyDiff && str(item.verdict) === 'same') return false
      if (!needle) return true
      return str(item.id).toLowerCase().includes(needle) || str(item.name).toLowerCase().includes(needle)
    })
  }, [rows, filter, onlyDiff])

  const changedRows = React.useMemo(() => {
    // Flatten the per-reading diffs: the panel wants "this refresh changed these",
    // not a per-realm structure the reader has to reassemble.
    const out = []
    for (const item of readings) {
      const reading = obj(item)
      if (!reading.ok) continue
      for (const row of arr(reading.changedDetail)) {
        const detail = obj(row)
        out.push({ realm: str(reading.realm), id: str(detail.id), from: detail.from, to: detail.to })
      }
    }
    return out
  }, [readings])

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    state.error ? h(Notice, { tone: 'bad' }, state.error) : null,

    // ---- 概览 ----
    h(Card, {
      title: '模型倍率',
      sub: '国内版与国际版分开读取；上游调整后点「重新读取」即可拿到最新倍率',
      side: h('div', { className: 'wbx-row' },
        h(Chip, { tone: 'idle' }, `国内版 ${fmtInt(totals.cn)}`),
        h(Chip, { tone: 'idle' }, `国际版 ${fmtInt(totals.intl)}`),
        num(totals.differs) > 0 ? h(Chip, { tone: 'warn' }, `${fmtInt(totals.differs)} 个两版不同`) : null,
        h(Btn, { mini: true, busy: busy === 'read', onClick: () => takeReading(false, false) }, '重新读取'),
        h(Btn, { mini: true, variant: 'primary', busy: busy === 'refresh', onClick: () => takeReading(true, false) }, '向上游刷新')),
    },
      h('div', { className: 'wbx-update-grid' },
        h(KV, { k: '国内版读取于', v: snapshotAge(cn.fetchedAt) }),
        h(KV, { k: '国际版读取于', v: snapshotAge(intl.fetchedAt) }),
        h(KV, { k: '两版差异', v: num(totals.differs) > 0 ? `${fmtInt(totals.differs)} 个模型倍率不同` : '无差异' }),
        h(KV, { k: '单边模型', v: `${fmtInt(totals.only)} 个` }),
        num(totals.unknown) > 0
          ? h(KV, { k: '倍率未解析', v: h('span', { style: { color: 'var(--wbx-bad)' } }, `${fmtInt(totals.unknown)} 个（上游字段异常）`) })
          : null,
        h(KV, {
          k: '后台巡检',
          // The watcher re-reads only the gateway's cached catalogue, so this says
          // what it is and is not allowed to touch.
          v: watcher.enabled === true
            ? `每 ${fmtInt(watcher.intervalMinutes)} 分钟（只读网关缓存）`
            : '已关闭',
        }),
        watcher.enabled === true && str(watcher.nextRunAt)
          ? h(KV, { k: '下次巡检', v: fmtIso(watcher.nextRunAt) })
          : null,
        watcher.lastError
          ? h(KV, { k: '巡检上次错误', v: h('span', { style: { color: 'var(--wbx-bad)' } }, str(watcher.lastError)) })
          : null),
      h('p', { className: 'wbx-muted' },
        '「重新读取」只读网关已有的目录（不发上游请求）；「向上游刷新」会让网关重新拉一次上游目录，'
        + '同一版本 30 秒内只能拉一次，被限流时网关会说明还有多久可再试。'),
      h(Notice, { tone: 'info' },
        'DeepSeek 官方 1214 是后端升级，不是 WorkBuddy 新 ID。2026-12-15 10:24 +08:00 最小流式请求实测国际版 credit=0；'
        + 'WorkBuddy 响应未提供 system_fingerprint / model_version，故不据旧目录文案或 384K 上限断言版本。'),
    ),

    ['intl', 'cn'].map(realm => {
      const evidence = flashEvidence[realm]
      if (!evidence) return null
      const isIntl = realm === 'intl'
      const promo = promotions.find(item => obj(item).id === 'deepseek-v4.1-flash-free-now' && obj(item).realm === realm)
      const hyFree = promotions.find(item => arr(obj(item).modelIds).includes('hy4flash-free')
        && obj(item).realm === realm && obj(item).active === true)
      const hint = isIntl
        ? `2026-12-15 10:24 +08:00 实测 credit=0；目录倍率 ${evidence.credits || '未知'}。`
        : `当前目录倍率 ${evidence.credits || '未知'}，未见与国际版相同的零积分依据。`
      return h(Card, {
        key: realm,
        title: `${isIntl ? '国际版' : '国内版'} DeepSeek Flash · 版本与费用状态`,
        sub: '版本与费用分开取证，不把活动期限或输出上限当作模型指纹',
      },
        h('div', { className: 'wbx-update-grid' },
          h(KV, { k: '调用 ID', v: 'deepseek-v4.1-flash' }),
          h(KV, { k: '当前费用', v: hint }),
          h(KV, { k: '后端版本指纹', v: '响应未提供 · 无法证实 1214' }),
          h(KV, { k: '目录文案', v: evidence.release ? `写 ${evidence.release}，仅作参考` : '未标日期版本' }),
          isIntl
            ? h(KV, { k: 'DeepSeek Free now 截止', v: obj(promo).validUntil ? fmtIso(obj(promo).validUntil) : '未见活动字段' })
            : h(KV, { k: '当前计费依据', v: '目录倍率非 0；其他赠送与抵扣另计' })),
        isIntl
          ? h('p', { className: 'wbx-muted' },
              '您补充的「DeepSeek 免费至 12 月底」在当前活动字段中未获证实：DeepSeek Free now 截止见上。'
              + `hy4flash-free 是另一个模型的活动（截止 ${obj(hyFree).validUntil ? fmtIso(obj(hyFree).validUntil) : '见活动表'}），不能用来解释 DeepSeek。`
              + '本次实测零积分不代表无限额或持续免费，仍受账号与每日配额限制。')
          : null,
      )
    }),

    // ---- 本次刷新改了什么 ----
    changedRows.length > 0
      ? h(Card, {
          title: '本次刷新检出的变价',
          sub: '与上一次读取相比',
          side: h(Btn, { mini: true, variant: 'quiet', onClick: () => { setReadings([]) } }, '清除'),
        },
        h('div', { className: 'wbx-table-wrap' },
          h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null,
              h('th', null, '版本'), h('th', null, '模型'), h('th', { className: 'wbx-num' }, '原倍率'),
              h('th', { className: 'wbx-num' }, '现倍率'), h('th', null, '方向'))),
            h('tbody', null, changedRows.map((row, index) => {
              const before = num(row.from)
              const after = num(row.to)
              const up = Number.isFinite(before) && Number.isFinite(after) ? after > before : null
              return h('tr', { key: `${row.realm}-${row.id}-${index}` },
                h('td', null, row.realm === 'intl' ? '国际版' : '国内版'),
                h('td', { className: 'wbx-mono' }, row.id),
                h('td', { className: 'wbx-num' }, multiplierText(row.from)),
                h('td', { className: 'wbx-num' }, multiplierText(row.to)),
                h('td', null, up === null
                  ? h(Chip, { tone: 'idle' }, '无法比较')
                  : h(Chip, { tone: up ? 'bad' : 'ok' }, up ? '涨价' : '降价')))
            })))),
      )
      : null,

    // ---- 正在进行的优惠活动 ----
    //
    // The upstream expresses a time-limited price cut as a `modelPromotions`
    // entry with a date window, and the gateway does not parse that field at all.
    // Showing it here is the only way the window (and its deadline) is visible.
    activePromotions.length > 0
      ? h(Card, {
          title: '正在进行的优惠活动',
          sub: '来自上游 /v3/config 的 modelPromotions；网关自身不解析这个字段',
          side: h(Chip, { tone: 'ok' }, `${fmtInt(activePromotions.length)} 个进行中`),
        },
        h('div', { className: 'wbx-table-wrap' },
          h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null,
                h('th', null, '活动'), h('th', null, '渠道'), h('th', null, '适用模型'),
              h('th', { className: 'wbx-num' }, '折后价'), h('th', null, '截止'))),
            h('tbody', null, activePromotions.map((row, index) => {
              const item = obj(row)
              const factor = item.factor === null || item.factor === undefined ? null : num(item.factor)
              return h('tr', { key: `${str(item.realm)}-${str(item.id)}-${index}` },
                h('td', null,
                  h(Chip, { tone: 'ok' }, str(item.label) || '优惠'),
                  h('div', { className: 'wbx-mono' }, str(item.id)),
                  str(item.hoverText) ? h('div', { className: 'wbx-muted' }, str(item.hoverText)) : null),
                h('td', null, str(item.realm) === 'intl' ? '国际版' : '国内版'),
                h('td', { className: 'wbx-mono' }, arr(item.modelIds).map(str).join('、')),
                h('td', { className: 'wbx-num' },
                  factor === 0 ? h('b', null, '免费') : multiplierText(factor)),
                h('td', { className: 'wbx-mono' },
                  str(item.validUntil) ? fmtIso(item.validUntil) : '长期'))
            })))),
      )
      : null,

    // ---- 免费优先路由 ----
    //
    // The Host mirrors the live catalogue and the gateway's adaptive alias.
    // Free candidates come first, paid ones are only a fallback.
    h(RoutingCard, { onNotice: setNotice }),

    // ---- 双版对照 ----
    h(Card, {
      title: '双版倍率对照',
      sub: '「国际版上游价」按上游活动折算；与「网关价」不同时标红。版本说明按两版目录原文保留',
      side: h('div', { className: 'wbx-row' },
        h(Field, {
          className: 'wbx-input--mini',
          value: filter,
          placeholder: '筛选模型',
          onChange: value => setFilter(value),
        }),
        h(SwitchLine, { checked: onlyDiff, onChange: setOnlyDiff }, '只看差异')),
    },
      !hasSnapshot
        ? (busy ? h(Skeleton, { rows: 5 }) : h(Empty, null, '还没有读取过模型倍率；点「向上游刷新」拉一次。'))
        : visibleRows.length === 0
          ? h(Empty, null, onlyDiff ? '两个版本的倍率完全一致' : '没有符合筛选的模型')
          : h('div', { className: 'wbx-table-wrap' },
              h('table', { className: 'wbx-table' },
                h('thead', null, h('tr', null,
                  h('th', null, '模型 ID'),
                  h('th', null, '名称'),
                  h('th', { className: 'wbx-num' }, '国内版'),
                  h('th', { className: 'wbx-num' }, '国际版'),
                  h('th', { className: 'wbx-num' }, '上游价'),
                  h('th', null, '对照'))),
                h('tbody', null, visibleRows.map(row => {
                  const item = obj(row)
                  const verdict = multiplierVerdict(item)
                  const truth = upstreamById.get(str(item.id)) || {}
                  // The published cell shows what the gateway says; the upstream cell
                  // shows what is actually charged. A mismatch is the whole reason
                  // this column exists, so it is called out rather than averaged.
                  const realValue = truth.value
                  const mismatch = truth.mismatch === true
                  return h('tr', { key: str(item.id) },
                    h('td', { className: 'wbx-mono', title: str(item.id) }, str(item.id)),
                    h('td', { title: releaseDescription(item) || str(item.name) },
                      h('div', null, str(item.name) || '—'),
                      str(item.id) === 'deepseek-v4.1-flash'
                        ? h('div', { className: 'wbx-muted' }, '后端版本未由指纹确认')
                        : modelReleaseBadge(obj(upstreamByRealmId.get(`intl:${str(item.id)}`)).backendRelease
                          || obj(upstreamByRealmId.get(`cn:${str(item.id)}`)).backendRelease)),
                    h('td', { className: 'wbx-num' },
                      str(item.cnCredits)
                        ? h('span', { title: `上游原文 ${str(item.cnCredits)}` }, multiplierText(item.cn))
                        : h('span', { className: 'wbx-muted' }, '未上架')),
                    h('td', { className: 'wbx-num' },
                      str(item.intlCredits)
                        ? h('span', { title: `上游原文 ${str(item.intlCredits)}` }, multiplierText(item.intl))
                        : h('span', { className: 'wbx-muted' }, '未上架')),
                    h('td', { className: 'wbx-num' },
                      truth.value === undefined || truth.value === null
                        ? h('span', { className: 'wbx-muted' }, '—')
                        : mismatch
                          ? h('b', { style: { color: 'var(--wbx-bad)' }, title: '网关显示与上游真实报价不一致' },
                              `${multiplierText(realValue)} ≠`)
                          : h('span', null, multiplierText(realValue)),
                      str(truth.promotionLabel)
                        ? h('span', { className: 'wbx-mini-chip', 'data-tone': 'ok' }, str(truth.promotionLabel))
                        : null),
                    h('td', null, h(Chip, { tone: verdict.tone }, verdict.label)))
                })))),
    ),

    // ---- 变价历史（Host 保留的最近若干次） ----
    history.length > 0
      ? h(Card, { title: '变价历史', sub: `最近 ${fmtInt(history.length)} 次有变化的读取` },
          h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '时间'), h('th', null, '版本'),
                h('th', { className: 'wbx-num' }, '变价'), h('th', { className: 'wbx-num' }, '新增'),
                h('th', { className: 'wbx-num' }, '下线'), h('th', null, '明细'))),
              h('tbody', null, history.map((row, index) => {
                const item = obj(row)
                const detail = arr(item.detail)
                return h('tr', { key: index },
                  h('td', { className: 'wbx-mono' }, fmtIso(item.at)),
                  h('td', null, str(item.realm) === 'intl' ? '国际版' : '国内版'),
                  h('td', { className: 'wbx-num' }, fmtInt(item.changed)),
                  h('td', { className: 'wbx-num' }, fmtInt(item.added)),
                  h('td', { className: 'wbx-num' }, fmtInt(item.removed)),
                  h('td', { className: 'wbx-muted', title: detail.map(d => `${str(obj(d).id)} ${multiplierText(obj(d).from)}→${multiplierText(obj(d).to)}`).join('\n') },
                    detail.length > 0
                      ? detail.slice(0, 3).map(d => `${str(obj(d).id)} ${multiplierText(obj(d).from)}→${multiplierText(obj(d).to)}`).join('；')
                      : '—'))
              })))),
        )
      : null,
  )
}
/**
 * 免费优先路由 — put free models first, keep paid only as a fallback.
 * The Host mirrors the gateway's adaptive alias and current catalogue prices,
 * so an advertised free base id stays first and a paid `-sg` fallback is demoted.
 */
function RoutingCard(props) {
  const p = props || {}
  const [plan, setPlan] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [realm, setRealm] = React.useState('intl')

  React.useEffect(() => { void load() }, [realm])

  async function load() {
    try {
      const data = await fetchModelRouting()
      setPlan(obj(obj(data).plan)[realm] || null)
    } catch {
      setPlan(null)
    }
  }

  async function apply(order) {
    setBusy('apply')
    try {
      const result = await applyModelRouting(order, realm)
      if (typeof p.onNotice === 'function') {
        p.onNotice({ tone: 'ok', text: str(result.message) || '已应用' })
      }
      await load()
    } catch (error) {
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'bad', text: `应用失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  const order = arr(plan && plan.order)
  const free = arr(plan && plan.free)
  const paid = arr(plan && plan.paid)
  const demoted = plan && plan.leadDemoted === true

  return h(Card, {
    title: '免费优先路由',
    sub: '每日活跃按「先免费、无免费可用才用付费」的顺序尝试',
    side: h('div', { className: 'wbx-row' },
      h(SelectField, {
        label: '',
        value: realm,
        options: [
          { value: 'intl', label: '国际版' },
          { value: 'cn', label: '国内版' },
        ],
        onChange: setRealm,
      }),
      h(Btn, { mini: true, busy: busy === 'apply', onClick: () => apply(order) }, '按此顺序应用'),
      h(Btn, { mini: true, variant: 'quiet', busy: busy === 'apply', onClick: () => apply([]) }, '恢复自动')),
  },
    demoted
      ? h(Notice, { tone: 'warn' },
          `网关自动顺序首位「${str(arr(plan && plan.automatic)[0])}」是付费模型`
          + (plan.demotionReason === 'alias' ? '（其出站别名指向收费通道）' : '')
          + '，已排到免费模型之后。')
      : null,
    !plan
      ? h(Empty, null, '还没读到上游报价；先在上面点「向上游刷新」。')
      : h('div', { className: 'wbx-stack' },
          h('p', { className: 'wbx-field-label' }, '应用后的尝试顺序：'),
          h('div', { className: 'wbx-row' },
            order.length === 0
              ? h('span', { className: 'wbx-muted' }, '（无候选）')
              : order.map((id, index) => h(Chip, {
                  key: `${id}-${index}`,
                  tone: index < free.length ? 'ok' : 'warn',
                }, `${index + 1}. ${id}`))),
          h('p', { className: 'wbx-muted' },
            `免费 ${fmtInt(free.length)} 个、付费 ${fmtInt(paid.length)} 个；`
            + (paid.length > 0
                ? '只有全部免费候选失败时才会用到付费模型。'
                : '当前没有付费回退项。')),
          arr(plan && plan.stored).length > 0
            ? h('p', { className: 'wbx-muted' }, `网关当前固定顺序：${arr(plan && plan.stored).join(' → ')}`)
            : h('p', { className: 'wbx-muted' }, '网关当前为自动模式（未固定候选列表）。')),
  )
}
