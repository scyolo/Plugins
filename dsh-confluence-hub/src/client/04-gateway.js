// 网关模块：网关模型清单（目录 / 能力 / 思考档位 / 在售倍率 / 勾选）、
// 出站 TLS 指纹、定价服务、模型别名、代理出口槽。
//
// 本页不展示也不修改网关的默认出口：在视图里的版本由「总览」的版本卡片决定
// （shared realmView），这里只继承。模型目录来自 `GET /v1/models?realm=…`——
// 网关的 `_key_ok()` 认面板会话，所以面板不需要持有 API Key；目录是只读元数据，
// Host 的 allow-list 只对这一个 `/v1/…` 路径开口，聊天/图像/视频仍被拒绝。

const GATEWAY_REALMS = [
  { id: 'intl', label: '国际版' },
  { id: 'cn', label: '国内版' },
]

/** Human label for a realm id, used where only a name is needed. */
function realmName(realm) {
  const found = GATEWAY_REALMS.find(item => item.id === str(realm))
  return found ? found.label : (str(realm) || '未知版本')
}

/** Cap the number of models the catalog can show, so a runaway list cannot lock the page. */
const CATALOG_MAX_ROWS = 400

/** `1000000` → `1M`, `192000` → `192K`, `64000` → `64K`. */
function fmtWindow(value) {
  const n = num(value)
  if (!n) return '—'
  const k = Math.round(n / 1000)
  return k >= 1000 ? `${(k / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 })}M` : `${k}K`
}

/**
 * Parse a catalogue `credits` string into a number, or null.
 *
 * The upstream writes this field loosely. Alongside the expected `x0.11` it also
 * ships `x0.34 credits` and `x1.33 credits` — the trailing word is part of the
 * value, not decoration. Treating the whole string as a number made
 * `Number('1.33 credits')` NaN, and the old badge then printed that raw string:
 * the multiplier silently disappeared for exactly the models whose entry was
 * wordier, which is the one thing this column exists to show.
 *
 * Returns null when there is no usable number, so the caller shows '—' instead of
 * inventing a price.
 */
function parseCredits(value) {
  const raw = str(value).trim()
  if (!raw) return null
  // First number in the string: covers `x0.11`, `x0.34 credits`, `0.11`, `×1.33`.
  const match = raw.match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  const parsed = Number(match[0])
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * Turn the catalog's `credits` field into a badge.
 *
 * `value` is carried alongside the text so callers can compare multipliers across
 * realms and across refreshes without re-parsing the display string.
 */
function creditsBadge(credits) {
  const raw = str(credits).trim()
  if (!raw) return { kind: 'none', text: '—', value: null }
  const value = parseCredits(raw)
  if (value === null) {
    return { kind: 'unknown', text: raw, value: null, title: `上游返回的倍率不是数字：${raw}` }
  }
  if (value === 0) return { kind: 'free', text: '限时免费 0.00x', value: 0 }
  return { kind: 'ratio', text: `${value.toFixed(2)}x`, value }
}

/** Capability badges derived from the several spellings the catalog uses. */
function modelCaps(model) {
  const m = obj(model)
  const caps = obj(m.capabilities)
  const abilities = obj(m.abilities)
  const modalities = arr(m.input_modalities).map(str)

  const vision = m.supports_vision === true
    || m.vision === true
    || m.multimodal === true
    || caps.vision === true
    || abilities.vision === true
    || modalities.includes('image')
  const tools = m.supports_tool_calls === true
    || caps.tool_calls === true
    || abilities.functionCall === true
    || abilities.function_call === true
  const reasoning = m.supports_reasoning === true
    || caps.reasoning === true
    || abilities.reasoning === true
    || arr(m.reasoning_efforts).length > 0
    || Boolean(str(m.reasoning_fixed_effort))

  const out = []
  if (vision) out.push({ key: 'vision', label: '视觉', tone: 'ok' })
  else if (str(m.vision_note)) out.push({ key: 'visionNote', label: '文本 (实测无视觉)', tone: 'warn', title: str(m.vision_note) })
  else out.push({ key: 'text', label: '文本', tone: 'idle' })
  if (tools) out.push({ key: 'tools', label: '工具', tone: 'ok' })
  if (reasoning) out.push({ key: 'reasoning', label: '推理', tone: 'accent' })
  return out
}

/** Reasoning-level summary: the levels offered and whether thinking can be turned off. */
function modelReasoning(model) {
  const m = obj(model)
  const efforts = arr(m.reasoning_efforts).map(str).filter(Boolean)
  if (efforts.length === 0 && !str(m.reasoning_fixed_effort)) {
    return { efforts: [], note: '', canDisable: true, isReasoning: false }
  }
  const isReasoning = true
  const canDisable = m.reasoning_can_disable !== false && m.always_reasoning !== true
  const fallback = str(m.reasoning_fixed_effort) || str(m.reasoning_default_effort)
  const note = canDisable
    ? (fallback ? `默认 ${fallback}` : '可关闭思考')
    : `默认 ${fallback || (efforts[0] || '—')} · 不可关闭思考`
  return { efforts, note, canDisable, isReasoning }
}

function modelSamples(model) {
  const m = obj(model)
  const out = []
  if (m.temperature !== null && m.temperature !== undefined) out.push(`温度 ${str(m.temperature)}`)
  if (m.top_p !== null && m.top_p !== undefined) out.push(`top_p ${str(m.top_p)}`)
  return out
}

/** The green banner that says where the catalog came from. */
function catalogSourceText(catalog) {
  const meta = obj(catalog)
  if (!meta.source) return '数据来源：未知（网关未提供来源信息）'
  const at = num(meta.fetched_at) ? fmtTime(meta.fetched_at) : '—'
  if (meta.source === 'remote' || meta.source === 'endpoint') {
    return `✓ 当前为通过 API 获取的最新数据 · 刷新时间 ${at} · 来源 上游 API`
  }
  if (meta.source === 'codearts') return `✓ 当前为 CodeArts 模型目录 · 刷新时间 ${at}`
  if (meta.source === 'cache' || meta.source === 'file') return `当前为桌面客户端缓存文件 · 文件时间 ${at}`
  return `当前为内置快照 · 重新检查时间 ${at}`
}

function GatewayModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000

  const [query, setQuery] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [selection, setSelection] = React.useState(null)
  const [savingSelection, setSavingSelection] = React.useState(false)
  const saveTimer = React.useRef(null)

  const status = useLoader(fetchStatus, [], pollMs * 2)
  const realmInfo = useLoader(async () => (await gwData('/realm')).payload, [], pollMs * 4)
  const settings = useLoader(async () => (await gwData('/settings')).payload, [], pollMs * 4)
  const slots = useLoader(async () => (await gwData('/proxy/slots')).payload, [], pollMs * 4)
  const pricing = useLoader(async () => (await gwData('/pricing')).payload, [], pollMs * 6)
  const selectionState = useLoader(async () => (await gwData('/agents/model-selection')).payload, [], 0)

  const defaultRealm = str(realmInfo.data && realmInfo.data.current)
    || str(obj(obj(obj(status.data).gateway).health).realm)
    || 'intl'
  // The realm follows 总览: whichever realm card is active there decides the
  // catalog shown here. Falling back to the gateway's default exit only covers the
  // moment before that selection has been made.
  const realm = str(p.realmView) || defaultRealm

  const catalog = useLoader(async () => {
    const result = await gwData('/v1/models', { query: { realm } })
    if (!result.ok) throw new Error(result.error || '模型清单读取失败')
    return {
      models: arr(result.payload.data).slice(0, CATALOG_MAX_ROWS),
      meta: obj(result.payload.catalog),
    }
  }, [realm], 0)

  // Selection is global (not per realm) and three-state: the gateway stores
  // `None` (never saved → everything counts as selected), `[]` (explicitly none)
  // or a list. Seed the local draft from that once.
  React.useEffect(() => {
    if (selection !== null) return
    if (!selectionState.data) return
    const configured = selectionState.data.configured === true
    setSelection(configured ? new Set(arr(selectionState.data.selected_models).map(str)) : null)
  }, [selectionState.data, selection])

  const models = arr(catalog.data && catalog.data.models)
  const meta = obj(catalog.data && catalog.data.meta)
  const health = obj(obj(obj(status.data).gateway).health)
  const outbound = obj(health.outbound_tls)
  const aliases = obj(settings.data && settings.data.model_aliases)
  const aliasEntries = Object.keys(aliases).map(key => ({ from: key, to: str(aliases[key]) }))
  const slotRows = arr(slots.data && slots.data.slots)

  /** `null` draft means "never configured" → every model counts as selected. */
  const isSelected = React.useCallback(
    id => (selection === null ? true : selection.has(id)),
    [selection],
  )

  const selectedCount = selection === null ? models.length : models.filter(m => selection.has(str(m.id))).length

  const visible = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return models
    return models.filter(model => {
      const m = obj(model)
      const caps = modelCaps(m).map(item => item.label).join(' ')
      const hay = [str(m.id), str(m.name), str(m.description), str(m.vendor), caps].join(' ').toLowerCase()
      return hay.includes(needle)
    })
  }, [models, query])

  async function persistSelection(nextSet) {
    setSelection(nextSet)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    // Coalesce a burst of clicks into one write; the gateway stores a plain list.
    saveTimer.current = setTimeout(async () => {
      setSavingSelection(true)
      try {
        const list = [...nextSet].sort()
        const result = await gwAction('/agents/model-selection', { models: list })
        if (!result.ok) throw new Error(result.message)
        setNotice({ tone: 'ok', text: `已保存模型勾选：${list.length} 个` })
      } catch (error) {
        setNotice({ tone: 'bad', text: `保存模型勾选失败：${errText(error)}` })
        void selectionState.reload()
      } finally {
        setSavingSelection(false)
      }
    }, 350)
  }

  React.useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
  }, [])

  function toggleModel(id) {
    const base = selection === null ? new Set(models.map(m => str(m.id))) : new Set(selection)
    if (base.has(id)) base.delete(id)
    else base.add(id)
    void persistSelection(base)
  }

  function bulkSelection(kind) {
    if (kind === 'all') return persistSelection(new Set(models.map(m => str(m.id))))
    if (kind === 'none') return persistSelection(new Set())
    if (kind === 'invert') {
      const base = selection === null ? new Set(models.map(m => str(m.id))) : new Set(selection)
      const next = new Set()
      for (const m of models) {
        const id = str(m.id)
        if (!base.has(id)) next.add(id)
      }
      return persistSelection(next)
    }
    return undefined
  }

  async function refreshCatalog() {
    setBusy('refresh-catalog')
    setNotice(null)
    try {
      const result = await gwAction('/catalog/refresh', { realm })
      setNotice(actionNotice('刷新模型清单', result))
      await catalog.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `刷新模型清单失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function run(label, path, body, reloads) {
    setBusy(label)
    setNotice(null)
    try {
      const result = await gwAction(path, body)
      setNotice(actionNotice(label, result))
      if (result.ok) await Promise.all((reloads || []).map(fn => fn()))
    } catch (error) {
      setNotice({ tone: 'bad', text: `${label}失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  return h('div', { className: 'wbx-stack' },
    // ---- page header ----
    // This page does not report or switch the gateway's exit region: the realm in
    // view is chosen on 总览 and inherited here, so the catalog below always
    // matches the realm card selected there.
    h('div', { className: 'wbx-page-head' },
      h('div', { className: 'wbx-page-head-text' },
        h('h2', { className: 'wbx-page-title' }, '网关模型'),
        h('p', { className: 'wbx-page-sub' }, '当前出口的模型目录、能力、思考档位与在售倍率。')),
      h('span', { className: 'wbx-page-hint' },
        `当前跟随「总览」的版本选择：${realmName(realm)}`),
    ),

    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    catalog.error ? h(Notice, { tone: 'bad' }, catalog.error) : null,

    // ---- the catalog card ----
    h(Card, {
      title: h('span', { className: 'wbx-catalog-title' },
        '网关模型清单',
        h('span', { className: 'wbx-catalog-realm' }, `（${realmName(realm)}）`),
        h('span', { className: 'wbx-catalog-count' }, `（共 ${fmtInt(models.length)} 个）`),
        h('span', { className: 'wbx-catalog-selected' }, `· 已选 ${fmtInt(selectedCount)}`)),
      side: h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, onClick: () => bulkSelection('all'), disabled: savingSelection }, '全选'),
        h(Btn, { mini: true, onClick: () => bulkSelection('none'), disabled: savingSelection }, '全不选'),
        h(Btn, { mini: true, onClick: () => bulkSelection('invert'), disabled: savingSelection }, '反选'),
        h('span', { className: 'wbx-muted wbx-catalog-lede' },
          '展示当前视图下官方对话大模型、上下文容量、推理/视觉能力、思考控制、默认采样参数及在售倍率'),
        h(Btn, { mini: true, busy: busy === 'refresh-catalog', onClick: refreshCatalog }, '刷新模型清单')),
    },
      h('div', { className: 'wbx-filter-bar wbx-filter-bar--plain' },
        h('input', {
          className: 'wbx-input wbx-filter-search',
          placeholder: '搜索模型 ID、名称或能力',
          value: query,
          onChange: event => setQuery(event.target.value),
        }),
        query ? h(Btn, { mini: true, onClick: () => setQuery('') }, '清除筛选') : null,
        h('span', { className: 'wbx-row-end' }),
        query ? h('span', { className: 'wbx-muted' }, `显示 ${fmtInt(visible.length)} / ${fmtInt(models.length)} 个模型`) : null,
      ),

      h('p', { className: 'wbx-catalog-note' },
        '只有勾选的模型才会写入 DSH 等客户端（一键配置）；默认全部勾选，可用表头「全选 / 全不选 / 反选」批量调整，改完请重新一键配置并重启客户端。'),

      h('div', { className: 'wbx-catalog-banner' },
        h('span', { className: 'wbx-catalog-banner-text' }, catalogSourceText(meta))),

      catalog.loading && models.length === 0 ? h(Skeleton, { rows: 5 }) : null,
      !catalog.loading && models.length === 0
        ? h(Empty, null, '暂无可用模型；点「刷新模型清单」向上游重新获取')
        : null,
      models.length > 0 && visible.length === 0
        ? h(Empty, null, '没有符合当前条件的模型')
        : null,

      visible.length > 0
        ? h('div', { className: 'wbx-table-wrap wbx-catalog-wrap' },
            h('table', { className: 'wbx-table wbx-table--models' },
              h('thead', null, h('tr', null,
                h('th', null, '模型 ID'),
                h('th', null, '名称'),
                h('th', null, '消费倍率 / 优惠'),
                h('th', null, '模型能力'),
                h('th', { className: 'wbx-num' }, '上下文窗口'),
                h('th', { className: 'wbx-num' }, '最大输出'),
                h('th', null, '思考档位'),
                h('th', null, '默认采样参数'))),
              h('tbody', null, visible.map((model, index) => {
                const m = obj(model)
                const id = str(m.id) || `model-${index}`
                const checked = isSelected(id)
                const badge = creditsBadge(m.credits)
                const caps = modelCaps(m)
                const reasoning = modelReasoning(m)
                const samples = modelSamples(m)
                return h('tr', { key: id, 'data-off': checked ? 'false' : 'true' },
                  h('td', null,
                    h('label', { className: 'wbx-model-id' },
                      h('input', {
                        type: 'checkbox',
                        checked,
                        'aria-label': `勾选 ${id}`,
                        onChange: () => toggleModel(id),
                      }),
                      h('span', { className: 'wbx-mono' }, id))),
                  h('td', { title: str(m.description) },
                    str(m.name) || '—',
                    m.is_default === true ? h('span', { className: 'wbx-mini-chip', 'data-tone': 'ok' }, '默认') : null),
                  h('td', null,
                    badge.kind === 'free'
                      ? h('span', { className: 'wbx-badge-soft', 'data-tone': 'ok' }, badge.text)
                      : badge.kind === 'ratio'
                        ? h('span', { className: 'wbx-badge-soft' }, badge.text)
                        : h('span', { className: 'wbx-muted' }, badge.text)),
                  h('td', null,
                    h('div', { className: 'wbx-cap-row' }, caps.map(cap =>
                      h('span', {
                        key: cap.key,
                        className: 'wbx-badge-soft',
                        'data-tone': cap.tone,
                        title: cap.title || undefined,
                      }, cap.label)))),
                  h('td', { className: 'wbx-num' },
                    h('b', null, fmtWindow(m.context_length || (arr(m.context_windows)[0])))),
                  h('td', { className: 'wbx-num' },
                    m.max_output_tokens ? h('b', null, fmtWindow(m.max_output_tokens)) : '—'),
                  h('td', null,
                    reasoning.isReasoning
                      ? h('div', { className: 'wbx-think' },
                          h('div', { className: 'wbx-cap-row' },
                            reasoning.efforts.slice(0, 5).map(level =>
                              h('span', {
                                key: level,
                                className: 'wbx-badge-soft',
                                'data-tone': 'accent',
                                title: `思考档位 ${level}`,
                              }, level))),
                          h('span', { className: 'wbx-think-note' }, reasoning.note))
                      : h('span', { className: 'wbx-muted' }, '—')),
                  h('td', null,
                    samples.length > 0
                      ? h('div', { className: 'wbx-sample' }, samples.map(item =>
                          h('span', { key: item, className: 'wbx-sample-chip' }, item)))
                      : h('span', { className: 'wbx-muted' }, '—')))
              }))))
        : null,
    ),

    // ---- secondary gateway surfaces ----
    h('div', { className: 'wbx-grid' },
      h(Card, { title: '出站 TLS 指纹' },
        h(KV, { k: '请求模式', v: str(outbound.requested_mode) || '—' }),
        h(KV, { k: '实际路线', v: str(outbound.last_route) || '—' }),
        h(KV, { k: '桥状态', v: str(outbound.bridge_state) || '—' }),
        h(KV, { k: '回退原因', v: str(outbound.last_fallback_reason) || '无' }),
        h('p', { className: 'wbx-muted' }, '要走 Go/uTLS 桥需在网关环境变量设 WB_TLS_FINGERPRINT=node；auto 会在桥不可用时回退 Python/OpenSSL。'),
      ),

      h(Card, { title: '定价服务' },
        pricing.error ? h(Notice, { tone: 'bad' }, pricing.error) : null,
        h(KV, { k: '总开关', v: pricing.data && pricing.data.master_enabled ? '已启用' : '未启用' }),
        h(KV, { k: '运行中', v: pricing.data && pricing.data.running ? '是' : '否' }),
        h(KV, { k: '策略数', v: fmtInt(pricing.data && pricing.data.policies) }),
        h(KV, { k: '模型数', v: fmtInt(pricing.data && pricing.data.models) }),
        h('div', { className: 'wbx-row' },
          h(Btn, { mini: true, busy: busy === '刷新定价', onClick: () => run('刷新定价', '/pricing/refresh', {}, [pricing.reload]) }, '刷新定价')),
      ),

      h(Card, { title: '模型别名', sub: settings.data && settings.data.model_aliases_enabled ? '开关已开启' : '开关关闭：别名不生效' },
        h('div', { className: 'wbx-row' },
          h(SwitchLine, {
            checked: settings.data ? settings.data.model_aliases_enabled === true : false,
            disabled: busy === '切换别名开关' || !settings.data,
            onChange: value => run('切换别名开关', '/settings/save', { model_aliases_enabled: value }, [settings.reload]),
          }, '启用模型别名')),
        aliasEntries.length === 0
          ? h(Empty, null, '尚未配置任何别名')
          : h('div', { className: 'wbx-table-wrap' },
              h('table', { className: 'wbx-table' },
                h('thead', null, h('tr', null, h('th', null, '别名（对外）'), h('th', null, '实际模型 ID'))),
                h('tbody', null, aliasEntries.map(entry =>
                  h('tr', { key: entry.from },
                    h('td', { className: 'wbx-mono' }, entry.from),
                    h('td', { className: 'wbx-mono' }, entry.to || '—')))))),
      ),
    ),

    h(Card, { title: '代理出口槽', sub: '账号可绑定独立出口' },
      slots.error ? h(Notice, { tone: 'bad' }, slots.error) : null,
      !slots.loading && slotRows.length === 0
        ? h(Empty, null, '尚未配置代理槽')
        : slotRows.length === 0
          ? h(Skeleton, { rows: 2 })
          : h('div', { className: 'wbx-table-wrap' },
              h('table', { className: 'wbx-table' },
                h('thead', null, h('tr', null,
                  h('th', null, '名称'), h('th', null, '地址'), h('th', null, '账号'), h('th', { className: 'wbx-num' }, '绑定数'))),
                h('tbody', null, slotRows.map((row, index) => {
                  const item = obj(row)
                  const label = str(item.label) || str(item.name) || str(item.id) || `槽 ${index + 1}`
                  return h('tr', { key: label },
                    h('td', null, label),
                    h('td', { className: 'wbx-mono', title: str(item.url) || str(item.proxy) }, str(item.url) || str(item.proxy) || '—'),
                    h('td', null, str(item.username) || (item.password ? '有认证' : '无认证')),
                    h('td', { className: 'wbx-num' }, fmtInt(item.bound)))
                })))),
    ),
  )
}
