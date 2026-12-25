// The request ring holds at most 500 entries across all channels. Only the
// persisted UTC+8 day buckets can answer per-provider totals over time.
const CHANNEL_COUNTERS = ['requests', 'reportedRequests', 'errors', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']

function channelDay(ms) {
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 10)
}

function sumChannelCounters(rows) {
  const totals = {}
  for (const field of CHANNEL_COUNTERS) {
    totals[field] = rows.reduce((sum, row) => sum + num(row[field]), 0)
  }
  return totals
}

function channelUsageDays(history, provider, now) {
  const days = new Map(history.map(item => [item.day, item]))
  return Array.from({ length: 30 }, (_, offset) => {
    const day = channelDay(now - offset * 86400000)
    const providers = arr(days.get(day)?.channels).flatMap(group => arr(group.providers).filter(item => item.provider === provider))
    const accounts = providers.flatMap(item => arr(item.accounts))
    return { day, accounts, totals: sumChannelCounters(providers.map(item => obj(item.totals))) }
  })
}

function useChannelUsage(rpc, provider, tab) {
  const enabled = ['overview', 'accounts', 'usage'].includes(tab)
  return useLoader(async () => {
    const [history, current] = await Promise.allSettled([
      rpc('usage.tokenLedgerHistory', { sinceDays: 30 }),
      rpc('usage.tokenLedger', { limit: 500 }),
    ])
    const dayRows = history.value?.history
    const entries = current.value?.snapshot?.entries
    if (!Array.isArray(dayRows) && !Array.isArray(entries)) throw new Error('渠道用量读取失败。')
    return {
      days: Array.isArray(dayRows) ? channelUsageDays(dayRows, provider, Date.now()) : null,
      entries: Array.isArray(entries) ? entries.filter(item => item?.provider === provider) : null,
    }
  }, [rpc, provider], 30000, enabled)
}

function channelUsageGroups(days, byModel) {
  const groups = new Map()
  function add(id, totals) {
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(totals)
  }
  for (const day of days) {
    for (const account of day.accounts) {
      if (byModel) {
        for (const model of arr(account.models)) add(model.model, model)
      } else add(account.accountId, obj(account.totals))
    }
  }
  return Array.from(groups, ([id, counters]) => ({ id, ...sumChannelCounters(counters) }))
    .sort((a, b) => b.inputTokens + b.outputTokens - a.inputTokens - a.outputTokens)
}

function channelTokenCount(row) {
  if (row.usageReported === false || (row.reportedRequests === 0 && row.requests > 0)) return '—'
  return fmtCompact(num(row.inputTokens) + num(row.outputTokens))
}

function ChannelUsage({ usage, names, channel, directory }) {
  const [range, setRange] = useState(7)
  const [upstream, setUpstream] = useState(false)
  const [selected, setSelected] = useState('')
  const accountId = names.has(selected) ? selected : names.keys().next().value
  const days = arr(usage.data?.days).slice(0, range)
  const totals = sumChannelCounters(days.map(day => day.totals))
  const cacheBase = totals.inputTokens + totals.cacheReadTokens
  const hasUsage = !totals.requests || totals.reportedRequests > 0
  const chronological = days.slice().reverse()
  const labels = chronological.map(day => day.day.slice(5))
  const counts = field => chronological.map(day => day.totals[field])
  const chart = range > 1 && totals.requests > 0
  const unreported = totals.requests - totals.reportedRequests
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-row' },
      h('strong', null, channel.name + ' 用量'),
      h('span', { className: 'wbx-muted' }, '按北京时间统计'),
      h('span', { className: 'wbx-row-end' }),
      h(ChannelSegments, { label: '用量区间', values: [[1, '今日'], [7, '近 7 天'], [30, '近 30 天']], selected: range, onSelect: setRange })),
    usage.error ? h(ChannelReadError, { result: usage }) : null,
    usage.loading && !usage.data ? h(Skeleton, null) : null,
    usage.data && !days.length ? h(Notice, { tone: 'warn' }, '日汇总暂不可用。') : null,
    days.length ? h('div', { className: 'wbx-stats' },
      h(Stat, { label: '请求次数', value: fmtInt(totals.requests), sub: fmtInt(totals.errors) + ' 次失败' }),
      h(Stat, { label: '成功率', value: totals.requests ? fmtPct(1 - totals.errors / totals.requests) : '—', tone: totals.errors ? 'warn' : 'ok' }),
      h(Stat, { label: 'Token 合计', value: channelTokenCount(totals), sub: unreported ? unreported + ' 次未报告用量' : '' }),
      h(Stat, { label: '输入 / 输出', value: hasUsage ? fmtCompact(totals.inputTokens) + ' / ' + fmtCompact(totals.outputTokens) : '—' }),
      h(Stat, { label: '推理 Token', value: hasUsage ? fmtCompact(totals.reasoningTokens) : '—' }),
      h(Stat, { label: '缓存命中率', value: cacheBase ? fmtPct(totals.cacheReadTokens / cacheBase) : '—',
        sub: hasUsage ? '读取 ' + fmtCompact(totals.cacheReadTokens) + ' · 写入 ' + fmtCompact(totals.cacheWriteTokens) : '' })) : null,
    chart ? h('div', { className: 'wbx-grid' },
      hasUsage ? h(Card, { title: '每日 Token' }, h(LineChart, { labels, ariaLabel: '输入输出 Token 趋势',
        series: [{ label: '输入', values: counts('inputTokens') }, { label: '输出', className: 'wbx-line--alt', values: counts('outputTokens') }] })) : null,
      h(Card, { title: '每日请求' }, h(BarChart, { labels, values: counts('requests'), height: 140, ariaLabel: '每日请求次数' }))) : null,
    days.length ? h('div', { className: 'wbx-grid' },
      h(ChannelUsageTable, { title: '按账号', rows: channelUsageGroups(days, false), names }),
      h(ChannelUsageTable, { title: '按模型', rows: channelUsageGroups(days, true) })) : null,
    channel.id === 'cline' && accountId ? h('div', { className: 'wbx-row' },
      h(ChannelSegments, { label: '请求记录来源', values: [[false, '渠道记录'], [true, '上游记录']], selected: upstream, onSelect: setUpstream }),
      upstream ? h('select', { className: 'wbx-select', 'aria-label': '上游记录账号', value: accountId, onChange: event => setSelected(event.target.value) },
        Array.from(names, ([id, nickname]) => h('option', { key: id, value: id }, nickname))) : null) : null,
    upstream && accountId ? h(ClineRecent, { key: accountId, rpc: directory.rpc, names, accountId }) : h(ChannelRecent, { usage, names }))
}

function ClineRecent({ rpc, names, accountId }) {
  const usage = useLoader(async () => {
    const result = await rpc('cline.requestLog', { provider: 'cline', accountId, limit: 100 })
    if (!Array.isArray(result?.rows)) throw new Error('暂时无法读取 Cline 请求记录。')
    const entries = result.rows.map(row => {
      // Compare output text against the generation time after the first text chunk.
      const output = num(row.outputTokens) - num(row.reasoningTokens)
      const elapsed = row.totalMs - row.ttfcMs
      const tps = row.usageReported && row.ttfcMs > 0 && elapsed > 0 && output > 0 ? output * 1000 / elapsed : null
      return { ...row, accountId, durationMs: row.totalMs, tps }
    })
    return { entries }
  }, [rpc, accountId], 0)
  return h('div', { className: 'wbx-stack' },
    usage.error ? h(ChannelReadError, { result: usage }) : null,
    h(ChannelRecent, { usage, names, cline: true }))
}

function ChannelUsageTable({ title, rows, names }) {
  return h(Card, { title, sub: fmtInt(rows.length) + ' 项' },
    !rows.length ? h(Empty, null, '此区间暂无请求。') : h('div', { className: 'wbx-table-wrap wbx-channel-compact' },
      h('table', { className: 'wbx-table' },
        h('thead', null, h('tr', null, ['名称', '请求', 'Token', '失败', '成功率'].map(label => h('th', { key: label }, label)))),
        h('tbody', null, rows.map(row => {
          const name = names?.get(row.id) || (row.id === '-' ? '未记录' : row.id)
          return h('tr', { key: row.id },
            h('td', { title: name }, name), h('td', null, fmtInt(row.requests)), h('td', null, channelTokenCount(row)),
            h('td', null, fmtInt(row.errors)), h('td', null, row.requests ? fmtPct(1 - row.errors / row.requests) : '—'))
        })))))
}

function ChannelRecent({ usage, names, cline = false }) {
  const [limit, setLimit] = useState(10)
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState({})
  function setFilter(key, value) {
    setFilters(previous => ({ ...previous, [key]: value }))
    setPage(1)
  }
  const entries = arr(usage.data?.entries)
  const query = str(filters.query).trim().toLowerCase()
  const accountNames = new Map()
  const models = new Set()
  const filtered = entries.filter(entry => {
    const name = names.get(entry.accountId) || entry.accountId || '—'
    if (entry.accountId) accountNames.set(entry.accountId, name)
    if (entry.model) models.add(entry.model)
    if (filters.outcome && filters.outcome !== (entry.error ? 'error' : 'ok')) return false
    if (filters.account && entry.accountId !== filters.account) return false
    if (filters.model && entry.model !== filters.model) return false
    return !query || [entry.accountId, name, entry.model].some(value => str(value).toLowerCase().includes(query))
  })
  const pages = Math.max(1, Math.ceil(filtered.length / limit))
  const current = Math.min(page, pages)
  const visible = filtered.slice((current - 1) * limit, current * limit)
  const headers = ['时间', '模型', '账号', cline ? '上游' : '来源', '结果', '耗时', '首字', 'Token/s', '输入', '输出', '缓存命中', 'Token 合计']
  if (cline) headers.push('推理强度', '推理 Token')
  const detail = h('div', { className: 'wbx-table-wrap' },
    h('table', { className: 'wbx-table wbx-table--req' },
      h('thead', null, h('tr', null, headers.map(label => h('th', { key: label }, label)))),
      h('tbody', null, visible.map((row, index) => {
        const name = accountNames.get(row.accountId) || '—'
        return h('tr', { key: str(row.ts) + '-' + index },
          h('td', null, fmtTime(row.ts, { seconds: false })),
          h('td', { title: row.model }, row.model), h('td', { title: name }, name),
          h('td', null, cline ? row.upstream || '—' : row.channel === 'gateway' ? '网关' : '直连'),
          h('td', null, h(Chip, { tone: row.error ? 'bad' : 'ok' }, row.error ? '失败' : '成功')),
          h('td', null, row.durationMs ? fmtInt(row.durationMs) + ' ms' : '—'),
          h('td', null, row.ttftMs ? fmtInt(row.ttftMs) + ' ms' : '—'),
          h('td', null, fmtCredits(row.tps)),
          h('td', null, row.usageReported === false ? '—' : fmtInt(row.inputTokens)),
          h('td', null, row.usageReported === false ? '—' : fmtInt(row.outputTokens)),
          h('td', null, row.cacheReadTokens ? fmtInt(row.cacheReadTokens) : '—'),
          h('td', null, channelTokenCount(row)),
          cline ? h('td', null, row.effort || '—') : null,
          cline ? h('td', null, row.reasoningTokens ? fmtInt(row.reasoningTokens) : '—') : null)
      }))))
  return h(Card, {
    title: cline ? 'Cline 上游记录' : '最近请求', sub: fmtInt(filtered.length) + ' 条',
    side: h(React.Fragment, null,
      h(ChannelSegments, { label: '每页条数', values: [[10, '10'], [20, '20'], [50, '50'], [100, '100']], selected: limit,
        onSelect: value => { setLimit(value); setPage(1) } }),
      h(Btn, { mini: true, busy: usage.loading, onClick: usage.reload }, '刷新')),
  },
    h('div', { className: 'wbx-filter-bar' },
      h('input', { className: 'wbx-input wbx-filter-search', type: 'search', value: filters.query || '', 'aria-label': '搜索账号或模型',
        placeholder: '搜索模型或账号', onChange: event => setFilter('query', event.target.value) }),
      h(ChannelSelect, { label: '全部结果', choices: [['ok', '成功'], ['error', '失败']], value: filters.outcome || '', onChange: value => setFilter('outcome', value) }),
      cline ? null : h(ChannelSelect, { label: '全部账号', choices: Array.from(accountNames), value: filters.account || '', onChange: value => setFilter('account', value) }),
      h(ChannelSelect, { label: '全部模型', choices: Array.from(models, model => [model, model]), value: filters.model || '', onChange: value => setFilter('model', value) }),
      Object.values(filters).some(Boolean) ? h(Btn, { mini: true, onClick: () => { setFilters({}); setPage(1) } }, '清除筛选') : null),
    usage.loading && !usage.data ? h(Skeleton, null) : !usage.data?.entries ? h(Empty, null, '暂时无法读取请求明细。')
      : visible.length ? detail : h(Empty, null, entries.length ? '没有匹配的请求。' : '此渠道暂无近期请求。'),
    pages > 1 ? h('div', { className: 'wbx-row' },
      h('span', { className: 'wbx-row-end wbx-muted' }, '第 ' + current + ' / ' + pages + ' 页'),
      h(Btn, { mini: true, disabled: current === 1, onClick: () => setPage(current - 1) }, '上一页'),
      h(Btn, { mini: true, disabled: current === pages, onClick: () => setPage(current + 1) }, '下一页')) : null)
}
