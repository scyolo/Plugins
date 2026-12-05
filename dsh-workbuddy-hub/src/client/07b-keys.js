// ---------------------------------------------------------------------------
// API Key 管理 — 模型调用 Key 的增删改
//
// These are the keys a *client* presents to the gateway (`Authorization: Bearer`),
// not the upstream account credentials. Each one carries its own exit binding, so
// the panel has to make the intl/cn choice explicit: a key bound to `cn` cannot
// reach the international pool and vice versa.
//
// The gateway's save contract is an **upsert**, and getting it wrong destroys keys:
//
//   POST /settings/save { api_keys: [...], deleted_api_key_ids: [...] }
//
//   * a row with an empty `id` is new (the gateway mints the id on write);
//   * a row with an existing `id` and a blank `key` keeps the stored secret —
//     the panel only ever receives the masked form, so it cannot echo it back;
//   * `deleted_api_key_ids` names the rows to retire. Supplying it switches the
//     save into upsert mode, where a stored key the submission does not mention is
//     left alone. Without it the gateway treats the list as authoritative and
//     retires anything missing — which is how a stale second tab wipes keys.
//
// So this module always sends every row it knows about plus an explicit delete
// list, and never relies on omission to delete anything.
// ---------------------------------------------------------------------------

/** Exit binding options. Empty means "no restriction". */
const KEY_REALM_OPTIONS = [
  { value: '', label: '通用（不限版本）' },
  { value: 'intl', label: '国际版' },
  { value: 'cn', label: '国内版' },
]

function keyRealmLabel(realm) {
  const value = str(realm)
  if (value === 'intl') return '国际版'
  if (value === 'cn') return '国内版'
  if (value === 'codearts') return 'CodeArts'
  return '通用'
}

function keyRealmTone(realm) {
  const value = str(realm)
  if (value === 'intl') return 'accent'
  if (value === 'cn') return 'ok'
  return 'idle'
}

/** A blank draft for a new key. */
function newKeyDraft() {
  return {
    id: '',
    name: '',
    realm: '',
    key: '',
    models: [],
    accounts: [],
    concurrency_limit: 0,
    daily_token_limit: 0,
    enabled: true,
    /** True while the row is being created (changes the dialog wording). */
    isNew: true,
  }
}

/** Turn one gateway row into an editable draft. */
function keyDraftFrom(item) {
  const row = obj(item)
  return {
    id: str(row.id),
    name: str(row.name),
    realm: str(row.realm),
    // Never pre-fill the secret: the panel only has the masked form, and an empty
    // value is what tells the gateway to keep the stored one.
    key: '',
    models: arr(row.models).map(str),
    accounts: arr(row.accounts).map(str),
    concurrency_limit: num(row.concurrency_limit) || 0,
    daily_token_limit: num(row.daily_token_limit) || 0,
    enabled: row.enabled !== false,
    isNew: false,
    masked: str(row.masked),
  }
}

/**
 * Build the `api_keys` payload from the current rows plus one edited draft.
 *
 * Every existing row is echoed with its stored fields so the gateway has no reason
 * to fall back on a default; only the edited row takes the draft's values.
 */
function keysPayload(rows, draft) {
  const out = []
  for (const item of arr(rows)) {
    const row = obj(item)
    const id = str(row.id)
    if (!id) continue
    const edited = draft && str(draft.id) === id
    out.push({
      id,
      name: edited ? str(draft.name) : str(row.name),
      // Blank keeps the stored secret for an existing id (see the module header).
      key: '',
      realm: edited ? str(draft.realm) : str(row.realm),
      models: edited ? arr(draft.models).map(str) : arr(row.models).map(str),
      accounts: edited ? arr(draft.accounts).map(str) : arr(row.accounts).map(str),
      concurrency_limit: edited ? num(draft.concurrency_limit) || 0 : num(row.concurrency_limit) || 0,
      daily_token_limit: edited ? num(draft.daily_token_limit) || 0 : num(row.daily_token_limit) || 0,
      enabled: edited ? draft.enabled !== false : row.enabled !== false,
    })
  }
  if (draft && draft.isNew) {
    out.push({
      id: '',
      name: str(draft.name),
      key: str(draft.key),
      realm: str(draft.realm),
      models: arr(draft.models).map(str),
      accounts: arr(draft.accounts).map(str),
      concurrency_limit: num(draft.concurrency_limit) || 0,
      daily_token_limit: num(draft.daily_token_limit) || 0,
      enabled: draft.enabled !== false,
    })
  }
  return out
}

/**
 * Whitelist option kinds, in display order.
 *
 * A key's allow-list covers more than chat models: image / video models live on
 * `/v1/media/models` and are addressed by the same list. Offering only `/v1/models`
 * would make it impossible to grant a key media access — and equally easy to grant
 * it by accident — so the picker groups them and labels the expensive ones.
 */
const WHITELIST_KINDS = [
  { kind: 'chat', label: '对话模型', tone: 'idle' },
  { kind: 'image', label: '生图模型', tone: 'warn' },
  { kind: 'video', label: '生视频模型', tone: 'bad' },
  { kind: 'audio', label: '语音模型', tone: 'warn' },
  { kind: 'embed', label: '嵌入模型', tone: 'idle' },
]

/** Classify one `/v1/media/models` entry by its tags. */
function mediaKind(tags) {
  const list = arr(tags).map(str)
  if (list.some(tag => tag.includes('video'))) return 'video'
  if (list.some(tag => tag.includes('image'))) return 'image'
  if (list.some(tag => tag.includes('embed'))) return 'embed'
  // Audio models (text-to-speech, speech-to-text) are not image models. Falling back
  // to 'image' silently filed them under 生图 — wrong label, wrong warning tone, and
  // they are billed differently again.
  if (list.some(tag => /audio|speech|tts|voice|music/i.test(tag))) return 'audio'
  return 'other'
}

/** A scrollable checkbox grid used for the model / account whitelists. */
function WhitelistPicker(props) {
  const p = props || {}
  const options = arr(p.options)
  const selected = new Set(arr(p.value).map(str))
  const [filter, setFilter] = React.useState('')

  const visible = React.useMemo(() => {
    const needle = filter.trim().toLowerCase()
    if (!needle) return options
    return options.filter(item => str(obj(item).value).toLowerCase().includes(needle)
      || str(obj(item).label).toLowerCase().includes(needle))
  }, [options, filter])

  const toggle = value => {
    const next = new Set(selected)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    p.onChange([...next])
  }

  // Fixed group order so the list reads the same every time; empty groups are
  // dropped rather than left as headers with nothing under them.
  const groups = WHITELIST_KINDS
    .map(entry => ({ ...entry, items: visible.filter(item => str(obj(item).kind) === entry.kind) }))
    .filter(entry => entry.items.length > 0)
  const ungrouped = visible.filter(item => !WHITELIST_KINDS.some(entry => entry.kind === str(obj(item).kind)))
  if (ungrouped.length > 0) groups.push({ kind: 'other', label: '其他', tone: 'idle', items: ungrouped })

  return h('div', { className: 'wbx-field' },
    h('span', { className: 'wbx-field-label' }, `${p.label}（${selected.size > 0 ? `${fmtInt(selected.size)} 项` : '不限'}）`),
    options.length === 0
      ? h('p', { className: 'wbx-muted' }, p.emptyHint || '暂无可选项')
      : h('div', { className: 'wbx-stack' },
          h('div', { className: 'wbx-row' },
            h('input', {
              className: 'wbx-input wbx-input--mini',
              placeholder: '筛选',
              value: filter,
              onChange: event => setFilter(event.target.value),
            }),
            h(Btn, { mini: true, variant: 'quiet', onClick: () => p.onChange(visible.map(item => str(obj(item).value))) }, '全选当前'),
            h(Btn, { mini: true, variant: 'quiet', onClick: () => p.onChange([]) }, '清空')),
          h('div', { className: 'wbx-whitelist' }, groups.map(group =>
            h('div', { key: group.kind, className: 'wbx-whitelist-group' },
              h('div', { className: 'wbx-whitelist-head' },
                h(Chip, { tone: group.tone }, group.label),
                h('span', { className: 'wbx-muted' }, `${fmtInt(group.items.length)} 个`)),
              h('div', { className: 'wbx-whitelist-grid' }, group.items.map(item => {
                const option = obj(item)
                const value = str(option.value)
                return h('label', { key: value, className: 'wbx-whitelist-item', title: str(option.hint) || value },
                  h('input', {
                    type: 'checkbox',
                    checked: selected.has(value),
                    onChange: () => toggle(value),
                  }),
                  h('span', { className: 'wbx-mono' }, str(option.label) || value))
              }))))),
  ))
}

/**
 * The 模型调用 Key card.
 *
 * `apiKeys` is the live list from `/settings`; every mutation re-reads it through
 * `onChanged` so the table can never drift from what the gateway stored.
 */
function ApiKeysCard(props) {
  const p = props || {}
  const rows = arr(p.apiKeys)
  const [draft, setDraft] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [deleting, setDeleting] = React.useState('')
  const [revealed, setRevealed] = React.useState({})

  // Model options for the whitelist, per realm. Loaded once on first edit and
  // cached; a realm switch re-reads only that realm.
  const modelsByRealm = React.useRef({})
  const [modelOptions, setModelOptions] = React.useState([])
  const [accountOptions, setAccountOptions] = React.useState([])
  const [optionsLoading, setOptionsLoading] = React.useState(false)

  async function loadOptions(realm) {
    setOptionsLoading(true)
    try {
      const realms = realm ? [realm] : ['intl', 'cn']
      const collected = []
      for (const name of realms) {
        if (!modelsByRealm.current[name]) {
          // Chat models and media models live on two different routes but share one
          // allow-list, so both are loaded here. `/v1/media/models` is optional: a
          // gateway that does not expose it (or a text-only pool) must not break the
          // dialog, so a failure just leaves the chat models.
          const chat = await gwData('/v1/models', { query: { realm: name } })
          const options = arr(chat.payload.data).map(item => {
            const model = obj(item)
            return {
              value: str(model.id),
              label: str(model.id),
              kind: 'chat',
              hint: `${keyRealmLabel(name)} · 对话 · ${str(model.credits) || '倍率未知'}`,
            }
          })
          try {
            const media = await gwData('/v1/media/models', { query: { realm: name } })
            for (const entry of arr(media.payload.models)) {
              const model = obj(entry)
              const id = str(model.id)
              if (!id) continue
              options.push({
                value: id,
                label: id,
                kind: mediaKind(model.tags),
                hint: `${keyRealmLabel(name)} · ${arr(model.tags).map(str).join(', ') || '媒体'}`,
              })
            }
          } catch {
            /* media catalogue unavailable: chat models alone are still useful */
          }
          modelsByRealm.current[name] = options
        }
        collected.push(...modelsByRealm.current[name])
      }
      // Dedupe: the same id can exist on both exits.
      const seen = new Set()
      setModelOptions(collected.filter(item => (seen.has(item.value) ? false : seen.add(item.value))))
      if (accountOptions.length === 0) {
        const accounts = await gwData('/accounts', { query: { realm: 'all' } })
        setAccountOptions(arr(accounts.payload.accounts).map(item => {
          const account = obj(item)
          const name = str(account.nickname) || shortId(account.uid)
          return { value: str(account.uid), label: `${name} · ${keyRealmLabel(account.realm)}`, kind: 'account' }
        }))
      }
    } catch {
      /* an unavailable catalogue leaves the picker empty rather than failing the dialog */
    } finally {
      setOptionsLoading(false)
    }
  }

  function openNew() {
    const next = newKeyDraft()
    setDraft(next)
    void loadOptions(next.realm)
  }

  function openEdit(item) {
    const next = keyDraftFrom(item)
    setDraft(next)
    void loadOptions(next.realm)
  }

  async function save() {
    const current = draft
    if (!current) return
    if (current.isNew && !str(current.key).trim()) {
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'bad', text: '新 Key 必须填写密钥内容' })
      return
    }
    setBusy('save')
    try {
      const payload = { api_keys: keysPayload(rows, current) }
      const outcome = await gwAction('/settings/save', payload)
      if (!outcome.ok) throw new Error(outcome.message)
      setDraft(null)
      if (typeof p.onNotice === 'function') {
        p.onNotice({ tone: 'ok', text: current.isNew ? '已新增 API Key' : '已保存 API Key' })
      }
      if (typeof p.onChanged === 'function') await p.onChanged()
    } catch (error) {
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'bad', text: `保存失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function remove(item) {
    const id = str(obj(item).id)
    if (!id) return
    setBusy('delete')
    try {
      // Upsert mode with an explicit delete list: only this id is retired, every
      // other key is echoed back untouched.
      const payload = {
        api_keys: keysPayload(rows, null).filter(row => str(row.id) !== id),
        deleted_api_key_ids: [id],
      }
      const outcome = await gwAction('/settings/save', payload)
      if (!outcome.ok) throw new Error(outcome.message)
      setDeleting('')
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'ok', text: `已删除「${str(obj(item).name) || id}」` })
      if (typeof p.onChanged === 'function') await p.onChanged()
    } catch (error) {
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'bad', text: `删除失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /** Fetch the plaintext secret for copying. Panel session only, per key. */
  async function reveal(item) {
    const id = str(obj(item).id)
    if (!id) return
    setBusy(`reveal:${id}`)
    try {
      const result = await gwData('/settings/reveal', { query: { id } })
      const key = str(obj(result.payload).key)
      if (!key) throw new Error('网关没有返回明文（可能已删除）')
      setRevealed(prev => ({ ...prev, [id]: key }))
      await copyText(key)
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'ok', text: '明文已显示并复制到剪贴板' })
    } catch (error) {
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'bad', text: `读取失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  return h(Card, {
    title: '模型调用 Key',
    sub: '客户端调用网关时用的密钥；每个 Key 绑定一个版本，国际版与国内版的号池互不相通',
    side: h('div', { className: 'wbx-row' },
      h(Chip, { tone: 'idle' }, `${fmtInt(rows.length)} 个`),
      h(Btn, { mini: true, variant: 'primary', onClick: openNew }, '+ 新增 Key'),
      h(Btn, { mini: true, busy: busy === 'reload', onClick: () => p.onChanged && p.onChanged() }, '刷新')),
  },
    rows.length === 0
      ? h(Empty, null, '还没有模型调用 Key；点「+ 新增 Key」创建一个。')
      : h('div', { className: 'wbx-table-wrap' },
          h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null,
              h('th', null, '名称'),
              h('th', null, '版本'),
              h('th', null, '密钥'),
              h('th', null, '模型限制'),
              h('th', null, '账号限制'),
              h('th', { className: 'wbx-num' }, '日限额'),
              h('th', { className: 'wbx-num' }, '并发'),
              h('th', null, '状态'),
              h('th', null, '操作'))),
            h('tbody', null, rows.map((row, index) => {
              const item = obj(row)
              const id = str(item.id) || `key-${index}`
              const models = arr(item.models)
              const accounts = arr(item.accounts)
              const daily = num(item.daily_token_limit)
              const plain = revealed[str(item.id)]
              return h('tr', { key: id },
                h('td', null, str(item.name) || '未命名'),
                h('td', null, h(Chip, { tone: keyRealmTone(item.realm) }, keyRealmLabel(item.realm))),
                h('td', { className: 'wbx-mono', title: plain || undefined },
                  plain ? h('span', null, plain) : (str(item.masked) || '—')),
                h('td', { title: models.join(', ') }, models.length > 0 ? `${fmtInt(models.length)} 个` : '不限'),
                h('td', { title: accounts.join(', ') }, accounts.length > 0 ? `${fmtInt(accounts.length)} 个` : '不限'),
                h('td', { className: 'wbx-num' }, daily > 0 ? `${fmtInt(daily)} M` : '—'),
                h('td', { className: 'wbx-num' }, num(item.concurrency_limit) > 0 ? fmtInt(item.concurrency_limit) : '—'),
                h('td', null, h(Chip, { tone: item.enabled === false ? 'idle' : 'ok' }, item.enabled === false ? '已停用' : '启用')),
                h('td', null, h('div', { className: 'wbx-row' },
                  h(Btn, { mini: true, variant: 'quiet', onClick: () => openEdit(item) }, '编辑'),
                  h(Btn, {
                    mini: true,
                    variant: 'quiet',
                    busy: busy === `reveal:${str(item.id)}`,
                    title: '读取明文并复制到剪贴板',
                    onClick: () => reveal(item),
                  }, plain ? '复制' : '显示'),
                  deleting === str(item.id)
                    ? h(Btn, { mini: true, variant: 'danger', busy: busy === 'delete', onClick: () => remove(item) }, '确认删除？')
                    : h(Btn, { mini: true, variant: 'quiet', onClick: () => setDeleting(str(item.id)) }, '删除'))))
            })))),
    h('p', { className: 'wbx-muted' },
      '「通用」不限制版本；绑定版本后，用这个 Key 的请求只会派给该版本的账号。'
      + '删除会把密钥从网关抹掉（用量历史仍按 Key ID 保留）。'),

    draft
      ? h('div', { className: 'wbx-modal-backdrop', onClick: () => setDraft(null) },
          h('div', { className: 'wbx-modal wbx-modal--wide', onClick: event => event.stopPropagation() },
            h('h3', { className: 'wbx-modal-title' }, draft.isNew ? '新增模型调用 Key' : `编辑 Key · ${str(draft.name) || str(draft.masked)}`),
            h('div', { className: 'wbx-form' },
              h(Field, {
                label: '名称',
                value: draft.name,
                placeholder: '例如 DSH-国际版',
                onChange: value => setDraft({ ...draft, name: value }),
              }),
              h(SelectField, {
                label: '版本（决定这个 Key 能派给哪个号池）',
                value: draft.realm,
                options: KEY_REALM_OPTIONS,
                onChange: value => {
                  setDraft({ ...draft, realm: value })
                  void loadOptions(value)
                },
              }),
              h(Field, {
                label: draft.isNew ? '密钥内容' : '密钥内容（留空保持不变）',
                type: 'password',
                value: draft.key,
                placeholder: draft.isNew ? '粘贴要签发的 Key，例如 sk-...' : `当前 ${str(draft.masked) || '已保存'}，留空则不修改`,
                onChange: value => setDraft({ ...draft, key: value }),
              }),
              h('div', { className: 'wbx-row' },
                h(Field, {
                  label: '日 Token 限额（M，0 = 不限）',
                  value: draft.daily_token_limit,
                  onChange: value => setDraft({ ...draft, daily_token_limit: value }),
                }),
                h(Field, {
                  label: '并发上限（0 = 不限）',
                  value: draft.concurrency_limit,
                  onChange: value => setDraft({ ...draft, concurrency_limit: value }),
                })),
              h(SwitchLine, {
                checked: draft.enabled !== false,
                onChange: value => setDraft({ ...draft, enabled: value }),
              }, '启用这个 Key'),
              optionsLoading
                ? h('p', { className: 'wbx-muted' }, '正在读取该版本的模型目录…')
                : null,
              h(WhitelistPicker, {
                label: '模型白名单',
                value: draft.models,
                options: modelOptions,
                emptyHint: '还没有读到模型目录；留空表示不限模型',
                onChange: value => setDraft({ ...draft, models: value }),
              }),
              h(WhitelistPicker, {
                label: '账号白名单',
                value: draft.accounts,
                options: accountOptions,
                emptyHint: '没有读到账号列表；留空表示不限账号',
                onChange: value => setDraft({ ...draft, accounts: value }),
              })),
            h('div', { className: 'wbx-row' },
              h(Btn, { mini: true, onClick: () => setDraft(null) }, '取消'),
              h(Btn, { mini: true, variant: 'primary', busy: busy === 'save', onClick: save }, '保存')),
          ))
      : null,
  )
}