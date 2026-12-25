function ChannelCatalog({ channel, directory, names }) {
  const { rpc, reload } = directory
  const provider = channel.id
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [price, setPrice] = useState('')
  const catalog = useLoader(async () => {
    const data = await rpc('model.list', { provider })
    if (!Array.isArray(data?.models)) throw new Error('模型目录读取失败。')
    return data
  }, [rpc, provider], 0)
  const context = useLoader(async () => {
    const data = await rpc('model.getMaxContext', { provider })
    if (typeof data?.on !== 'boolean') throw new Error('暂时无法读取上下文设置。')
    return data
  }, [rpc, provider], 0, provider === 'trae')
  const provenance = obj(catalog.data?.catalog)
  const models = arr(catalog.data?.models).filter(item => item?.id)
  const current = models.filter(row => !row.historical)
  const free = current.filter(row => row.isFree === true)
  const enabled = current.filter(row => !row.disabled && !row.dead)
  const needle = query.trim().toLowerCase()
  const visible = models.filter(row => {
    if (filter === 'active' && (row.disabled || row.dead || row.historical)) return false
    if (filter === 'disabled' && !row.disabled) return false
    if (filter === 'dead' && !row.dead) return false
    if (filter === 'history' && !row.historical) return false
    if (price === 'free' && row.isFree !== true) return false
    if (price === 'paid' && row.isFree !== false) return false
    if (price === 'unknown' && typeof row.isFree === 'boolean') return false
    return !needle || [row.name, row.id].some(value => str(value).toLowerCase().includes(needle))
  })
  const locked = !!busy || !!catalog.error || catalog.loading
  const checked = provenance.refreshedAt ? fmtTime(provenance.refreshedAt, { seconds: false }) : ''
  const source = provenance.snapshotDate ? '快照 ' + provenance.snapshotDate
    : provenance.source === 'live' && checked ? (provenance.cached ? '缓存于 ' : '更新于 ') + checked : ''

  async function change(method, params) {
    if (busy) return
    setBusy(method)
    setError('')
    try {
      const response = await rpc(method, { provider, ...params }, 90000)
      if (method === 'model.refresh' && !response?.refreshed) throw new Error('未获取到新目录，请稍后重试。')
      if (method === 'model.setMaxContext') await context.reload()
      await Promise.all([catalog.reload(), reload()])
    } catch (err) { setError(errText(err)) } finally { setBusy('') }
  }

  function bulk(disabled) {
    const modelIds = visible.filter(row => !row.historical && !row.dead && !!row.disabled !== disabled).map(row => row.id)
    if (!modelIds.length) return
    const label = disabled ? '停用' : '启用'
    if (window.confirm('确认' + label + ' ' + channel.name + ' 中筛选出的 ' + modelIds.length + ' 个模型？')) {
      void change('model.setDisabledMany', { disabled, modelIds })
    }
  }

  function modelRow(row) {
    const priceLabel = row.isFree === true ? '免费' : row.isFree === false ? '计费' : '—'
    return h('tr', { key: row.id },
      h('td', null, h('div', { className: 'wbx-channel-model', title: str(row.name || row.id) },
        h('strong', null, row.name || row.id),
        row.name && row.name !== row.id ? h('div', { className: 'wbx-mono wbx-muted' }, row.id) : null)),
      h('td', null, h(Chip, { tone: row.isFree ? 'ok' : undefined }, priceLabel)),
      h('td', null, h('div', { className: 'wbx-row' },
        row.historical ? h(Chip, null, '历史模型') : null,
        row.dead ? h(Chip, { tone: 'bad' }, '不可用') : h(Chip, { tone: row.disabled ? 'idle' : 'ok' }, row.disabled ? '已停用' : '已启用'))),
      h('td', null, row.dead ? h(Btn, { mini: true, disabled: locked, onClick: () => change('model.clearDead', { modelId: row.id }) }, '恢复模型')
        : row.historical ? h(Btn, { mini: true, disabled: locked, onClick: () => change('model.setDisabled', { modelId: row.id, disabled: false }) }, '移除停用记录')
        : h(Switch, { checked: !row.disabled, disabled: locked, label: '启用 ' + row.id,
            onChange: on => change('model.setDisabled', { modelId: row.id, disabled: !on }) })))
  }

  const selected = visible.filter(row => !row.historical && !row.dead)
  const statuses = [['active', '可用'], ['disabled', '已停用'], ['dead', '不可用'], ['history', '历史模型']]
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-stats' },
      h(Stat, { label: '当前目录', value: catalog.data ? current.length : '—' }),
      h(Stat, { label: '可用模型', value: catalog.data ? enabled.length : '—', tone: 'ok' }),
      h(Stat, { label: '标记免费', value: catalog.data ? free.length : '—' }),
      h(Stat, { label: '已停用', value: catalog.data ? current.filter(row => row.disabled).length : '—' })),
    h(Card, { title: channel.name + ' 模型目录', sub: source,
      side: h(React.Fragment, null,
        h(Btn, { mini: true, disabled: !!busy, busy: catalog.loading, onClick: catalog.reload }, '重新读取'),
        catalog.data?.canRefresh ? h(Btn, { mini: true, variant: 'primary', disabled: locked,
          busy: busy === 'model.refresh', onClick: () => change('model.refresh') }, '刷新目录') : null) },
      error ? h(Notice, { tone: 'warn' }, error) : null,
      catalog.error ? h(ChannelReadError, { result: catalog }) : null,
      provider === 'trae' && context.error ? h(ChannelReadError, { result: context }) : null,
      provider === 'trae' && context.data ? h('div', { className: 'wbx-row' },
        h(SwitchLine, { checked: context.data.on, disabled: locked || !!context.data.overriddenByEnv || context.loading,
          onChange: on => change('model.setMaxContext', { on }) }, '最大上下文'),
        context.data.overriddenByEnv ? h(Chip, null, '由环境变量指定') : null,
        arr(catalog.data?.traeAccounts).map((item, index) => h(Chip, { key: item.accountId },
          (names.get(item.accountId) || '账号 ' + (index + 1)) + ' · ' + (item.count ?? '—') + ' 个模型' + (item.retained ? '（缓存）' : '')))) : null,
      models.length ? h('div', { className: 'wbx-filter-bar' },
        h('input', { type: 'search', className: 'wbx-input wbx-filter-search', 'aria-label': '搜索模型',
          value: query, placeholder: '搜索模型名称或 ID', onChange: event => setQuery(event.target.value) }),
        h(ChannelSelect, { label: '全部状态', choices: statuses, value: filter, onChange: setFilter }),
        h(ChannelSelect, { label: '全部计费方式', choices: [['free', '免费'], ['paid', '计费'], ['unknown', '未标明']], value: price, onChange: setPrice }),
        h('span', { className: 'wbx-muted' }, visible.length + ' / ' + models.length + ' 个模型'),
        h(Btn, { className: 'wbx-row-end', mini: true, disabled: locked || !selected.some(row => row.disabled), onClick: () => bulk(false) }, '启用筛选项'),
        h(Btn, { mini: true, disabled: locked || !selected.some(row => !row.disabled), onClick: () => bulk(true) }, '停用筛选项')) : null,
      catalog.loading && !catalog.data ? h(Skeleton, null) : null,
      catalog.data && !visible.length ? h(Empty, null, models.length ? '没有匹配的模型。' : '暂无可用模型。') : null,
      visible.length ? h('div', { className: 'wbx-table-wrap wbx-channel-compact' },
        h('table', { className: 'wbx-table' },
          h('thead', null, h('tr', null, ['模型', '计费标记', '状态', '启用'].map(label => h('th', { key: label }, label)))),
          h('tbody', null, visible.map(modelRow)))) : null))
}

function channelBalanceText(balance, channel) {
  if (channel.unit === '%') {
    const packages = arr(balance?.packages).filter(item => Number.isFinite(item.remaining))
    return packages.length ? packages.map(item => str(item.name) + ' ' + fmtCredits(item.remaining) + '%').join(' · ') : '—'
  }
  if (!Number.isFinite(balance?.total)) return '—'
  const value = balance.total.toLocaleString('zh-CN', { maximumFractionDigits: 6 })
  return value + ' ' + (channel.unit || '积分')
}

function ChannelBalancePackage({ item, unit, balanceOnly }) {
  // Loomy and Raccoon put the current balance in both fields. They do not report a cap.
  const total = balanceOnly ? null : item.total
  const remaining = item.remaining
  const fraction = total > 0 && Number.isFinite(remaining) ? remaining / total : null
  const expiry = item.deductionEndTime || item.expiredTime || item.cycleEndTime
  const expired = item.deductionEndTime > 0 && item.deductionEndTime <= Date.now()
  return h('div', { className: 'wbx-account-summary' },
    h('div', { className: 'wbx-row' },
      h('span', null, item.name || '额度包'),
      expired || item.active === false ? h(Chip, { tone: 'warn' }, expired ? '已到期' : '当前不可用') : null,
      h('strong', { className: 'wbx-row-end' }, !Number.isFinite(remaining) ? '—'
        : unit === '%' ? fmtCredits(remaining) + '%' : fmtCredits(remaining) + (total > 0 ? ' / ' + fmtCredits(total) : '') + ' ' + unit)),
    fraction !== null ? h(RatioBar, { ratio: fraction, tone: fraction < 0.1 ? 'warn' : 'ok' }) : null,
    expiry ? h('span', { className: 'wbx-muted' }, (item.deductionEndTime || item.expiredTime ? '到期 ' : '周期结束 ') + fmtTime(expiry, { seconds: false })) : null)
}

function LoomyCreditLock({ rpc }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const state = useLoader(async () => {
    const result = await rpc('credits.permanentLock', { provider: 'loomy' })
    if (typeof result?.locked !== 'boolean') throw new Error('无法读取永久积分设置。')
    return result
  }, [rpc], 0)
  async function toggle(locked) {
    if (!window.confirm(locked ? '确认所有 Loomy 账号只使用临时积分？只剩永久积分的账号将暂停参与调用。' : '确认允许 Loomy 使用永久积分？')) return
    setError('')
    setSaving(true)
    try {
      await rpc('credits.permanentLock', { provider: 'loomy', locked })
    } catch (err) { setError(errText(err)) } finally {
      await state.reload()
      setSaving(false)
    }
  }
  return h(Card, { title: 'Loomy 扣费设置', sub: '锁定后，所有 Loomy 账号只使用临时积分。',
    side: state.data ? h(SwitchLine, { checked: state.data.locked, disabled: saving || state.loading || !!state.error, onChange: toggle }, '锁定永久积分') : null },
    state.loading && !state.data ? h(Skeleton, { rows: 1 }) : null,
    state.error ? h(ChannelReadError, { result: state }) : null,
    error ? h(Notice, { tone: 'warn' }, error) : null)
}

function ClineQuota({ rpc, rows }) {
  const quota = useLoader(async () => {
    const data = await rpc('cline.quota', { provider: 'cline' }, 90000)
    if (!Array.isArray(data?.accounts)) throw new Error('无法读取 Cline 订阅额度。')
    return new Map(data.accounts.map(item => [item.accountId, item]))
  }, [rpc], 0)
  const labels = { five_hour: '5 小时', seven_day: '每周', weekly: '每周', monthly: '每月', daily: '每日' }
  return h(Card, { title: 'Cline 订阅额度',
    side: h(Btn, { mini: true, busy: quota.loading, onClick: quota.reload }, '刷新订阅额度') },
    quota.error ? h(ChannelReadError, { result: quota }) : null,
    quota.loading && !quota.data ? h(Skeleton, null) : null,
    quota.data ? h('div', { className: 'wbx-grid' }, rows.map(row => {
      const account = quota.data.get(row.id)
      return h('div', { className: 'wbx-auto-sub', key: row.id },
        h('strong', null, row.nickname),
        !account?.ok ? h(Notice, { tone: 'warn' }, '订阅额度暂不可用。')
          : !arr(account.windows).length ? h('span', { className: 'wbx-muted' }, '暂无订阅窗口。')
          : account.windows.map((item, index) => {
            const used = item.percentUsed
            const reset = item.resetsAt
            return h('div', { key: index, className: 'wbx-account-summary' },
              h('div', { className: 'wbx-row' },
                h('span', null, labels[item.type] || item.type),
                h('strong', { className: 'wbx-row-end' }, Number.isFinite(used) ? '已用 ' + fmtCredits(used) + '%' : '—')),
              Number.isFinite(used) ? h(RatioBar, { ratio: used / 100, tone: used >= 90 ? 'warn' : 'ok' }) : null,
              reset ? h('span', { className: 'wbx-muted' }, fmtTime(reset, { seconds: /^\d{10}$/.test(reset) }) + ' 重置') : null)
          }))
    })) : null)
}

function channelBalanceError(error) {
  if (/凭据|授权|401|403/.test(str(error))) return '授权暂不可用，请在账号页检查登录状态。'
  if (/429|限流/.test(str(error))) return '查询过于频繁，请稍后刷新。'
  return '暂未获取到额度。'
}

function ChannelBalances({ channel, accounts, balances, rows, balanceMap, balanceRows, directory, onOpenTab }) {
  const [filter, setFilter] = useState('')
  const [details, setDetails] = useState(false)
  const unit = channel.unit || '积分'
  const selected = rows.some(row => row.id === filter) ? filter : ''
  const list = rows.filter(row => !selected || row.id === selected)
  const byId = new Map(balanceRows.map(row => [row.accountId, row]))
  const known = list.filter(row => channelBalanceText(balanceMap.get(row.id), channel) !== '—')
  const total = known.reduce((sum, row) => sum + num(balanceMap.get(row.id)?.total), 0)
  const balanceOnly = ['loomy', 'raccoon'].includes(channel.id)
  const stamp = balances.data ? fmtTime(balances.data.at, { seconds: false }) : ''
  const pending = accounts.loading && !accounts.data || balances.loading && rows.length > 0
  const ready = !!balances.data && !!rows.length
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-overview-bar' },
      h('strong', null, channel.name + ' 额度'),
      stamp ? h('span', { className: 'wbx-overview-bar-stamp' }, '更新于 ' + stamp) : null,
      h('span', { className: 'wbx-row-end' }),
      rows.length > 1 ? h(ChannelSelect, { label: '全部账号', choices: rows.map(row => [row.id, row.nickname]), value: selected, onChange: setFilter }) : null,
      channel.claim ? h(Btn, { mini: true, onClick: () => onOpenTab('automation') }, '查看签到') : null,
      channel.id === 'loomy' ? h(Btn, { mini: true, selected: details, onClick: () => setDetails(!details) }, details ? '收起扣费设置' : '查看扣费设置') : null,
      channel.id === 'cline' && rows.length ? h(Btn, { mini: true, selected: details, onClick: () => setDetails(!details) }, details ? '收起订阅额度' : '查询订阅额度') : null,
      h(Btn, { mini: true, variant: 'primary', busy: pending, disabled: !rows.length, onClick: balances.refresh }, '刷新额度')),
    details && channel.id === 'loomy' ? h(LoomyCreditLock, { rpc: directory.rpc }) : null,
    details && channel.id === 'cline' && list.length ? h(ClineQuota, { rpc: directory.rpc, rows: list }) : null,
    balances.error ? h(ChannelReadError, { result: balances }) : null,
    pending && !ready ? h(Skeleton, null) : null,
    accounts.data && !rows.length ? h(Empty, null, '请先在账号页登录。') : null,
    ready ? h('div', { className: 'wbx-stats' },
      unit !== '%' ? h(Stat, { label: '剩余' + unit, value: known.length ? total.toLocaleString('zh-CN', { maximumFractionDigits: 6 }) : '—', tone: 'ok' }) : null,
      h(Stat, { label: '已读取账号', value: known.length + ' / ' + list.length }),
      h(Stat, { label: '暂未取到额度', value: list.length - known.length, tone: list.length !== known.length ? 'warn' : 'idle' })) : null,
    ready ? h('div', { className: 'wbx-grid' }, list.map(row => {
      const balance = balanceMap.get(row.id)
      const record = byId.get(row.id)
      const tier = record?.extra?.accountTier
      const value = channelBalanceText(balance, channel)
      return h(Card, { key: row.id, title: row.nickname,
        sub: tier?.label ? h(Chip, { title: str(tier.title) }, str(tier.label)) : null,
        side: h(Pill, { tone: row.enabled ? 'ok' : 'idle' }, row.enabled ? '已启用' : '已停用') },
        value === '—' ? h(Notice, { tone: 'warn' }, channelBalanceError(record?.error)) : null,
        value !== '—' && unit !== '%' ? h('div', { className: 'wbx-realm-foot' },
          h('span', { className: 'wbx-realm-k' }, '剩余'), h('strong', { className: 'wbx-realm-v' }, value)) : null,
        channel.id === 'cline' ? null : arr(balance?.packages).map((item, i) => h(ChannelBalancePackage, { key: i, item, unit, balanceOnly })))
    })) : null)
}
