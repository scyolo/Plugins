// ---------------------------------------------------------------------------
// 用量 — requests, tokens, credits. Totals are folded from the recent-request
// rows (whose per-row shape is stable) so every number here is derived from
// data that was actually returned, never estimated.
// ---------------------------------------------------------------------------

// Outcome classification lives in 01-base.js: the gateway spells a success
// `completed`, and every module must agree on that.

/** Fold any row list into totals, for the KPI strip. */
function foldRows(rows) {
  const totals = {
    requests: 0, failed: 0, tokens: 0, prompt: 0, completion: 0, reasoning: 0,
    cached: 0, credit: 0, elapsed: 0, ttft: 0,
  }
  for (const row of arr(rows)) {
    const item = obj(row)
    totals.requests += 1
    if (!isSuccessOutcome(item.outcome)) totals.failed += 1
    totals.tokens += num(item.total_tokens)
    totals.prompt += num(item.prompt_tokens)
    totals.completion += num(item.completion_tokens)
    totals.reasoning += num(item.reasoning_tokens)
    totals.cached += num(item.cached_tokens)
    totals.credit += num(item.credit)
    totals.elapsed += num(item.elapsed_ms)
    totals.ttft += num(item.ttft_ms)
  }
  totals.cacheRate = totals.prompt > 0 ? totals.cached / totals.prompt : null
  totals.avgMs = totals.requests > 0 ? totals.elapsed / totals.requests : null
  totals.avgTtft = totals.requests > 0 ? totals.ttft / totals.requests : null
  totals.successRate = totals.requests > 0 ? 1 - totals.failed / totals.requests : null
  return totals
}

/** Bucket rows into the last 24 hourly slots by epoch-seconds `at`. */
function hourlyBuckets(rows) {
  const buckets = new Array(24).fill(0)
  const counts = new Array(24).fill(0)
  const now = Date.now()
  const hourMs = 3600 * 1000
  const startOfHour = Math.floor(now / hourMs) * hourMs
  for (const row of arr(rows)) {
    const at = num(obj(row).at) * 1000
    if (!at) continue
    const offset = Math.floor((startOfHour - at) / hourMs)
    if (offset < 0 || offset > 23) continue
    const index = 23 - offset
    buckets[index] += num(obj(row).total_tokens)
    counts[index] += 1
  }
  const labels = buckets.map((_, index) => {
    const d = new Date(startOfHour - (23 - index) * hourMs)
    return `${String(d.getHours()).padStart(2, '0')}时`
  })
  return { buckets, counts, labels }
}

/**
 * One percentile row of `/usage/perf`, as label/value pairs.
 *
 * The gateway computes this server-side from the tail of its usage log, so the
 * numbers cover more rows than a single page of `/usage/recent` and are the same
 * ones its own dashboard shows. Every field is optional: a build that predates
 * the route answers 404 and the whole card is simply not rendered.
 */
function perfRows(perf) {
  const data = obj(perf)
  const rows = []
  const push = (label, block, unit, note) => {
    const item = obj(block)
    if (num(item.samples) === 0 && num(item.avg) === 0) return
    rows.push({
      label,
      unit: unit || '',
      note: note || '',
      p50: num(item.p50),
      p90: num(item.p90),
      p99: num(item.p99),
      max: num(item.max),
      avg: num(item.avg),
    })
  }
  push('首字延迟 TTFT', data.ttft_ms, 'ms')
  push('生成耗时', data.generation_ms, 'ms')
  push('总耗时', data.wall_ms, 'ms')
  push('输出速度', data.tokens_per_sec, 'tok/s')
  if (obj(data.cache_hit_pct).samples !== undefined) push('缓存命中', data.cache_hit_pct, '%')
  return {
    rows,
    sampled: num(data.sampled),
    sampleFrom: num(data.sample_from),
    sampleCapped: data.sample_capped === true,
    successRate: data.success_rate_pct === null || data.success_rate_pct === undefined
      ? null
      : num(data.success_rate_pct),
    success: num(data.success),
    errors: num(data.errors),
  }
}

/** One latency/count value with the unit the gateway reported for it. */
function fmtMetric(value, unit) {
  const n = num(value)
  if (!Number.isFinite(n) || n === 0) return '—'
  if (unit === '%') return fmtPct(n)
  if (unit === 'tok/s') return n.toLocaleString(LOCALE, { maximumFractionDigits: 1 })
  return `${Math.round(n).toLocaleString(LOCALE)} ${unit}`.trim()
}

function UsageModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000
  const [realmScope, setRealmScope] = React.useState('')
  const [page, setPage] = React.useState(1)
  /** The usage request list opens at 10 rows, matching 总览. */
  const [limit, setLimit] = React.useState(10)
  const [outcome, setOutcome] = React.useState('')
  const [account, setAccount] = React.useState('')
  const [model, setModel] = React.useState('')
  const [keyFilter, setKeyFilter] = React.useState('')

  const scopeQuery = realmScope ? { realm: realmScope } : {}
  const sample = useLoader(
    async () => (await gwData('/usage/recent', { query: { ...scopeQuery, limit: 1000, page: 1 } })).payload,
    [realmScope],
    pollMs * 2,
  )
  const recent = useLoader(async () => {
    const query = { ...scopeQuery, limit, page }
    if (outcome) query.outcome = outcome
    if (account) query.account = account
    if (model) query.model = model
    if (keyFilter) query.key = keyFilter
    return (await gwData('/usage/recent', { query })).payload
  }, [realmScope, limit, page, outcome, account, model, keyFilter], 0)
  const byAccount = useLoader(async () => (await gwData('/usage/by-account')).payload, [], pollMs * 4)
  const remaining = useLoader(async () => (await gwData('/usage/remaining')).payload, [], pollMs * 4)
  // Both of these are newer gateway routes. They are loaded through a probe that
  // answers `null` on 404 so a v2.1.x gateway simply renders fewer cards instead
  // of showing a permanent red "读取失败" banner for a feature it never had.
  const perf = useLoader(async () => {
    const result = await gwData('/usage/perf', { query: { sample: 2000 } })
    if (!result.ok) return null
    return obj(result.payload)
  }, [], pollMs * 6)
  const creditTrend = useLoader(async () => {
    const result = await gwData('/usage/model-credit-trend', { query: { days: 14 } })
    if (!result.ok) return null
    return obj(result.payload)
  }, [], pollMs * 10)

  // A realm switch invalidates every filter chosen against the previous one.
  React.useEffect(() => {
    setPage(1)
    setAccount('')
    setModel('')
    setKeyFilter('')
  }, [realmScope])

  const sampleRows = arr(sample.data && sample.data.rows)
  const totals = React.useMemo(() => foldRows(sampleRows), [sampleRows])
  const hourly = React.useMemo(() => hourlyBuckets(sampleRows), [sampleRows])

  // filter option sources, derived from the loaded sample so the dropdowns match reality
  const options = React.useMemo(() => {
    const accounts = new Set()
    const models = new Set()
    // `/usage/recent?key=` compares against the row's `key` (the masked key id),
    // never against `key_name`, so keep id and label separate.
    const keys = new Map()
    for (const row of sampleRows) {
      const item = obj(row)
      if (str(item.account)) accounts.add(str(item.account))
      if (str(item.model)) models.add(str(item.model))
      const id = str(item.key)
      if (id && !keys.has(id)) keys.set(id, str(item.key_name) || id)
    }
    return {
      accounts: [...accounts].sort(),
      models: [...models].sort(),
      keys: [...keys.entries()].map(([id, label]) => ({ id, label })),
    }
  }, [sampleRows])

  const pageRows = arr(recent.data && recent.data.rows)
  const totalRows = num(recent.data && recent.data.total)
  const totalPages = num(recent.data && recent.data.total_pages) || 1
  const scanned = recent.data && recent.data.scanned
  const totalExact = recent.data ? recent.data.total_exact !== false : true

  const perAccount = React.useMemo(() => {
    const map = new Map()
    for (const row of sampleRows) {
      const item = obj(row)
      const name = str(item.account) || '（未知）'
      const entry = map.get(name) || { account: name, requests: 0, tokens: 0, credit: 0, failed: 0, cached: 0, prompt: 0 }
      entry.requests += 1
      entry.tokens += num(item.total_tokens)
      entry.credit += num(item.credit)
      entry.cached += num(item.cached_tokens)
      entry.prompt += num(item.prompt_tokens)
      if (!isSuccessOutcome(item.outcome)) entry.failed += 1
      map.set(name, entry)
    }
    return [...map.values()].sort((a, b) => b.tokens - a.tokens)
  }, [sampleRows])

  const serverByAccount = arr(byAccount.data && (byAccount.data.accounts || byAccount.data))

  // ---- 性能分位（/usage/perf，v2.2+） --------------------------------------
  const perfData = perf.data ? perfRows(perf.data) : null
  // ---- 积分换算趋势（/usage/model-credit-trend，v2.3.0） -------------------
  const trendDates = arr(obj(creditTrend.data).dates)
  const trendModels = arr(obj(creditTrend.data).models)
  const trendTop = React.useMemo(() => {
    // The gateway orders models by total tokens already; five keep the card
    // readable while still covering the models that actually ran.
    return trendModels.slice(0, 5).map(row => {
      const item = obj(row)
      const points = arr(item.points)
      const byDate = new Map()
      for (const point of points) {
        const entry = obj(point)
        if (str(entry.date)) byDate.set(str(entry.date), entry)
      }
      const values = trendDates.map(date => {
        const entry = byDate.get(str(date))
        return entry ? num(entry.credits_per_100m_tokens) : 0
      })
      return {
        model: str(item.model),
        values,
        totalTokens: points.reduce((sum, point) => sum + num(obj(point).tokens), 0),
        totalCredits: points.reduce((sum, point) => sum + num(obj(point).credits), 0),
        samples: points.reduce((sum, point) => sum + num(obj(point).samples), 0),
      }
    })
  }, [trendModels, trendDates])
  const trendLabels = trendDates.map(date => str(date).slice(5))

  return h('div', { className: 'wbx-stack' },
    sample.error ? h(Notice, { tone: 'bad' }, `用量读取失败：${sample.error}`) : null,

    h(Card, {
      title: '用量概览',
      sub: sampleRows.length > 0 ? `基于最近 ${fmtInt(sampleRows.length)} 条记录` : '',
      side: h(Btn, { mini: true, busy: sample.loading, onClick: () => { void sample.reload(); void byAccount.reload(); void remaining.reload() } }, '刷新'),
    },
      sample.loading && sampleRows.length === 0 ? h(Skeleton, { rows: 2 }) : null,
      h('div', { className: 'wbx-stats' },
        h(Stat, { label: '请求数', value: fmtInt(totals.requests), sub: totals.failed > 0 ? `${fmtInt(totals.failed)} 次未成功` : '全部成功' }),
        h(Stat, { label: '成功率', tone: totals.successRate !== null && totals.successRate < 0.9 ? 'warn' : 'ok', value: totals.successRate === null ? '—' : fmtPct(totals.successRate) }),
        h(Stat, { label: '总 Token', value: fmtCompact(totals.tokens) }),
        h(Stat, { label: '输入 / 输出', value: `${fmtCompact(totals.prompt)} / ${fmtCompact(totals.completion)}` }),
        h(Stat, { label: '缓存命中', tone: 'ok', value: totals.cacheRate === null ? '—' : fmtPct(totals.cacheRate) }),
        h(Stat, { label: '积分消耗', value: fmtCredits(totals.credit) }),
        h(Stat, { label: '平均耗时', value: totals.avgMs === null ? '—' : `${fmtInt(Math.round(totals.avgMs))} ms` }),
        h(Stat, { label: '平均首字', value: totals.avgTtft === null ? '—' : `${fmtInt(Math.round(totals.avgTtft))} ms` }),
      ),
    ),

    h('div', { className: 'wbx-grid' },
      h(Card, { title: '近 24 小时 Token 分布' },
        sampleRows.length === 0
          ? h(Empty, null, '暂无数据')
          : h(BarChart, {
              values: hourly.buckets,
              labels: hourly.labels,
              ariaLabel: '近 24 小时每小时 Token 用量',
              height: 130,
            })),
      h(Card, { title: '近 24 小时请求数' },
        sampleRows.length === 0
          ? h(Empty, null, '暂无数据')
          : h(BarChart, {
              values: hourly.counts,
              labels: hourly.labels,
              ariaLabel: '近 24 小时每小时请求数',
              height: 130,
            })),
    ),

    h(Card, { title: '按账号汇总', sub: '按 Token 倒序' },
      perAccount.length === 0
        ? h(Empty, null, '暂无可汇总的记录')
        : h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '账号'), h('th', { className: 'wbx-num' }, '请求'),
                h('th', { className: 'wbx-num' }, 'Token'), h('th', { className: 'wbx-num' }, '缓存命中'),
                h('th', { className: 'wbx-num' }, '积分'), h('th', { className: 'wbx-num' }, '未成功'))),
              h('tbody', null, perAccount.map(entry =>
                h('tr', { key: entry.account },
                  h('td', { title: entry.account }, entry.account),
                  h('td', { className: 'wbx-num' }, fmtInt(entry.requests)),
                  h('td', { className: 'wbx-num' }, fmtCompact(entry.tokens)),
                  h('td', { className: 'wbx-num' }, entry.prompt > 0 ? fmtPct(entry.cached / entry.prompt) : '—'),
                  h('td', { className: 'wbx-num' }, fmtCredits(entry.credit)),
                  h('td', { className: 'wbx-num' }, entry.failed > 0 ? fmtInt(entry.failed) : '—')))))),
    ),

    h(Card, { title: '请求明细', sub: totalExact ? `共 ${fmtInt(totalRows)} 条` : `已扫描 ${fmtInt(scanned)} 行 · 命中 ${fmtInt(totalRows)} 条` },
      h('div', { className: 'wbx-row' },
        h('select', { className: 'wbx-select', value: realmScope, onChange: event => setRealmScope(event.target.value) },
          h('option', { value: '' }, '全部版本'),
          h('option', { value: 'intl' }, '国际版'),
          h('option', { value: 'cn' }, '国内版')),
        h('select', { className: 'wbx-select', value: outcome, onChange: event => { setOutcome(event.target.value); setPage(1) } },
          h('option', { value: '' }, '全部结果'),
          h('option', { value: 'completed' }, '成功'),
          h('option', { value: 'failed' }, '失败'),
          h('option', { value: 'upstream_aborted' }, '上游中断'),
          h('option', { value: 'client_aborted' }, '客户端取消')),
        h('select', { className: 'wbx-select', value: account, onChange: event => { setAccount(event.target.value); setPage(1) } },
          h('option', { value: '' }, '全部账号'),
          options.accounts.map(value => h('option', { key: value, value }, value))),
        h('select', { className: 'wbx-select', value: model, onChange: event => { setModel(event.target.value); setPage(1) } },
          h('option', { value: '' }, '全部模型'),
          options.models.map(value => h('option', { key: value, value }, value))),
        h('select', { className: 'wbx-select', value: keyFilter, onChange: event => { setKeyFilter(event.target.value); setPage(1) } },
          h('option', { value: '' }, '全部 Key'),
          options.keys.map(item => h('option', { key: item.id, value: item.id }, item.label))),
        h('select', { className: 'wbx-select', value: String(limit), onChange: event => { setLimit(Number(event.target.value)); setPage(1) } },
          h('option', { value: '10' }, '10 条/页'),
          h('option', { value: '20' }, '20 条/页'),
          h('option', { value: '50' }, '50 条/页'),
          h('option', { value: '100' }, '100 条/页'),
          h('option', { value: '200' }, '200 条/页')),
        h('span', { className: 'wbx-row-end' }),
        h(Btn, { mini: true, busy: recent.loading, onClick: () => recent.reload() }, '查询'),
      ),
      recent.error ? h(Notice, { tone: 'bad' }, recent.error) : null,
      pageRows.length === 0
        ? (recent.loading ? h(Skeleton, { rows: 4 }) : h(Empty, null, '没有匹配的请求'))
        : h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '时间'), h('th', null, '模型'), h('th', null, '账号'),
                h('th', null, 'Key'), h('th', { className: 'wbx-num' }, '入/出'),
                h('th', { className: 'wbx-num' }, '缓存'), h('th', { className: 'wbx-num' }, '积分'),
                h('th', { className: 'wbx-num' }, '耗时'), h('th', null, '结果'))),
              h('tbody', null, pageRows.map((row, index) => {
                const item = obj(row)
                const fallback = fallbackNote(item)
                return h('tr', { key: `${str(item.at)}-${index}` },
                  h('td', { className: 'wbx-mono', title: fmtTime(item.at) }, fmtTime(item.at)),
                  h('td', { title: str(item.model) },
                    str(item.model) || '—',
                    fallback
                      ? h('span', {
                          className: 'wbx-mini-chip',
                          'data-tone': 'warn',
                          title: `原请求模型 ${fallback.from}，本次由 ${fallback.to} 服务`,
                          style: { marginLeft: '5px' },
                        }, '降级')
                      : null),
                  h('td', { title: str(item.account) }, str(item.account) || '—'),
                  h('td', { title: str(item.key_name) || str(item.key) }, str(item.key_name) || str(item.key) || '—'),
                  h('td', { className: 'wbx-num' }, `${fmtCompact(item.prompt_tokens)} / ${fmtCompact(item.completion_tokens)}`),
                  h('td', { className: 'wbx-num' }, num(item.cached_tokens) > 0 ? fmtCompact(item.cached_tokens) : '—'),
                  h('td', { className: 'wbx-num' }, num(item.credit) > 0 ? fmtCredits(item.credit) : '—'),
                  h('td', { className: 'wbx-num' }, item.elapsed_ms ? `${fmtInt(item.elapsed_ms)}` : '—'),
                  h('td', null, h(Chip, { tone: outcomeTone(item.outcome) }, outcomeLabel(item.outcome))))
              })))),
      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, disabled: page <= 1, onClick: () => setPage(Math.max(1, page - 1)) }, '上一页'),
        h('span', { className: 'wbx-muted' }, `第 ${fmtInt(page)} / ${fmtInt(totalPages)} 页`),
        h(Btn, { mini: true, disabled: page >= totalPages, onClick: () => setPage(page + 1) }, '下一页'),
      ),
    ),

    // ================= 性能分位（网关侧计算，覆盖比一页明细更多的行） =====
    perfData && perfData.rows.length > 0
      ? h(Card, {
          title: '性能分位',
          sub: `网关侧统计 · 采样 ${fmtInt(perfData.sampled)} 行${perfData.sampleCapped ? '（只覆盖最新的这些请求）' : ''}`,
          side: h('div', { className: 'wbx-row' },
            perfData.successRate !== null
              ? h(Chip, { tone: perfData.successRate >= 99 ? 'ok' : 'warn' }, `成功率 ${fmtPct(perfData.successRate)}`)
              : null,
            h(Btn, { mini: true, busy: perf.loading, onClick: () => perf.reload() }, '刷新')),
        },
          h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '指标'), h('th', { className: 'wbx-num' }, '平均'),
                h('th', { className: 'wbx-num' }, 'P50'), h('th', { className: 'wbx-num' }, 'P90'),
                h('th', { className: 'wbx-num' }, 'P99'), h('th', { className: 'wbx-num' }, '最大'))),
              h('tbody', null, perfData.rows.map(row => h('tr', { key: row.label },
                h('td', null, row.label, h('span', { className: 'wbx-muted' }, ` · ${row.unit}`)),
                h('td', { className: 'wbx-num' }, fmtMetric(row.avg, row.unit)),
                h('td', { className: 'wbx-num' }, fmtMetric(row.p50, row.unit)),
                h('td', { className: 'wbx-num' }, fmtMetric(row.p90, row.unit)),
                h('td', { className: 'wbx-num' }, fmtMetric(row.p99, row.unit)),
                h('td', { className: 'wbx-num' }, fmtMetric(row.max, row.unit))))))),
          h('p', { className: 'wbx-muted' },
            '网关从用量日志尾部采样后计算，与它自己的看板同源；成功率只看这批采样行。'),
        )
      : (perf.error ? h(Notice, { tone: 'warn' }, `性能分位不可用：${perf.error}`) : null),

    // ================= 积分换算（每 100M Token 消耗） =====================
    trendTop.length > 0 && trendDates.length > 0
      ? h(Card, {
          title: '积分换算趋势',
          sub: `每 100M Token 实际扣分 · 近 ${fmtInt(trendDates.length)} 天 · 仅统计成功且有扣分的文本对话`,
          side: h(Btn, { mini: true, busy: creditTrend.loading, onClick: () => creditTrend.reload() }, '刷新'),
        },
          h(LineChart, {
            series: trendTop.slice(0, 3).map((row, index) => ({
              key: row.model,
              label: row.model,
              className: index === 1 ? 'wbx-line--alt' : undefined,
              values: row.values,
            })),
            labels: trendLabels,
            height: 170,
            legend: true,
            ariaLabel: '各模型每 100M Token 的积分消耗趋势',
            emptyText: '该区间没有同时记录 Token 与扣分的成功对话',
          }),
          h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '模型'), h('th', { className: 'wbx-num' }, '样本'),
                h('th', { className: 'wbx-num' }, 'Token'), h('th', { className: 'wbx-num' }, '积分'),
                h('th', { className: 'wbx-num' }, '每 100M Token'))),
              h('tbody', null, trendTop.map(row => {
                const rate = row.totalTokens > 0 ? (row.totalCredits / row.totalTokens) * 100000000 : 0
                return h('tr', { key: row.model },
                  h('td', { className: 'wbx-mono', title: row.model }, row.model || '—'),
                  h('td', { className: 'wbx-num' }, fmtInt(row.samples)),
                  h('td', { className: 'wbx-num' }, fmtCompact(row.totalTokens)),
                  h('td', { className: 'wbx-num' }, fmtCredits(row.totalCredits)),
                  h('td', { className: 'wbx-num' }, rate > 0 ? fmtCredits(rate) : '—'))
              })))),
        )
      : null,

    h('div', { className: 'wbx-grid' },
      h(Card, { title: '剩余额度', sub: '来自 /usage/remaining · 按账号与模型' },
        remaining.error ? h(Notice, { tone: 'bad' }, remaining.error) : null,
        !remaining.data
          ? h(Skeleton, { rows: 3 })
          : (() => {
              const data = obj(remaining.data)
              const budgetRows = arr(data.rows)
              const modelRows = arr(data.models)
              if (budgetRows.length === 0 && modelRows.length === 0) {
                // No per-account budget yet; still report the window the gateway is measuring.
                const scalars = Object.entries(data).filter(([, value]) => value === null || typeof value !== 'object')
                if (scalars.length === 0) return h(Empty, null, '网关未返回剩余额度数据')
                return h('div', null,
                  h(KV, { k: '统计窗口', v: `${fmtDuration(data.window_seconds)}` }),
                  h(KV, { k: '生成于', v: str(data.generated_iso) || '—' }),
                  h('p', { className: 'wbx-muted' }, '暂无按账号的额度快照；在网关看板刷新积分或触发额度扫描后会出现。'))
              }
              return h('div', { className: 'wbx-stack' },
                h('div', { className: 'wbx-row' },
                  h(Chip, null, `窗口 ${fmtDuration(data.window_seconds)}`),
                  h(Chip, null, `生成于 ${str(data.generated_iso) || '—'}`),
                  h(Chip, null, `${fmtInt(budgetRows.length)} 个账号×模型组合`),
                ),
                budgetRows.length === 0
                  ? h(Empty, null, '暂无按账号的额度快照')
                  : h('div', { className: 'wbx-table-wrap' },
                      h('table', { className: 'wbx-table' },
                        h('thead', null, h('tr', null,
                          h('th', null, '账号'), h('th', null, '区域'), h('th', null, '模型'),
                          h('th', { className: 'wbx-num' }, '已用'), h('th', { className: 'wbx-num' }, '预算'),
                          h('th', { className: 'wbx-num' }, '剩余'), h('th', null, '重置'))),
                        h('tbody', null, budgetRows.map((row, index) => {
                          const item = obj(row)
                          const cooling = item.cooling === true
                          return h('tr', { key: `${str(item.uid)}-${str(item.model)}-${index}` },
                            h('td', { title: str(item.uid) }, str(item.nickname) || str(item.uid).slice(0, 8) || '—'),
                            h('td', null, accountRealmLabel(item.realm)),
                            h('td', { className: 'wbx-mono', title: str(item.model) }, str(item.model) || '—'),
                            h('td', { className: 'wbx-num' }, fmtCompact(item.used)),
                            h('td', { className: 'wbx-num' }, item.budget === null || item.budget === undefined ? (item.estimated ? '估算' : '—') : fmtCompact(item.budget)),
                            h('td', { className: 'wbx-num' }, item.remaining === null || item.remaining === undefined ? '—' : fmtCompact(item.remaining)),
                            h('td', null, cooling
                              ? h(Chip, { tone: 'warn' }, '冷却中')
                              : h('span', { className: 'wbx-muted' }, str(item.reset_iso) || '—')))
                        })))),
                modelRows.length > 0
                  ? h('div', { className: 'wbx-table-wrap' },
                      h('table', { className: 'wbx-table' },
                        h('thead', null, h('tr', null,
                          h('th', null, '模型'), h('th', null, '区域'), h('th', { className: 'wbx-num' }, '可用'),
                          h('th', { className: 'wbx-num' }, '冷却'), h('th', { className: 'wbx-num' }, '未知'))),
                        h('tbody', null, modelRows.map((row, index) => {
                          const item = obj(row)
                          return h('tr', { key: `${str(item.model)}-${index}` },
                            h('td', { className: 'wbx-mono' }, str(item.model) || '—'),
                            h('td', null, accountRealmLabel(item.realm)),
                            h('td', { className: 'wbx-num' }, fmtInt(item.available)),
                            h('td', { className: 'wbx-num' }, fmtInt(item.cooling)),
                            h('td', { className: 'wbx-num' }, fmtInt(item.unknown)))
                        }))))
                  : null,
              )
            })(),
      ),

      h(Card, { title: '服务端账号聚合', sub: '来自 /usage/by-account' },
        byAccount.error ? h(Notice, { tone: 'bad' }, byAccount.error) : null,
        serverByAccount.length === 0
          ? (byAccount.loading ? h(Skeleton, { rows: 3 }) : h(Empty, null, '暂无数据'))
          : h('div', { className: 'wbx-table-wrap' },
              h('table', { className: 'wbx-table' },
                h('thead', null, h('tr', null,
                  h('th', null, '账号'), h('th', { className: 'wbx-num' }, '请求'), h('th', { className: 'wbx-num' }, 'Token'))),
                h('tbody', null, serverByAccount.map((row, index) => {
                  const item = obj(row)
                  return h('tr', { key: index },
                    h('td', null, str(item.account) || str(item.uid) || str(item.name) || '—'),
                    h('td', { className: 'wbx-num' }, fmtInt(item.requests || item.count)),
                    h('td', { className: 'wbx-num' }, fmtCompact(item.total_tokens || item.tokens)))
                })))),
      ),
    ),
  )
}
