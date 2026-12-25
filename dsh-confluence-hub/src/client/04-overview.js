// ---------------------------------------------------------------------------
// 总览
//
// One screen for the two upstream realms. Clicking either realm card switches
// the view: the three metric cells and the request list below then describe that
// realm only.
//
// Per-realm numbers come from `/usage/analytics?realm=…`.summary.all_time — the
// same source the gateway's own dashboard reads: `requests` is the call count,
// `errors` counts non-success rows, `credit` is what was burned and `cost_cny`
// its estimated value. `/usage/recent?realm=…` is likewise realm-scoped and
// reports an exact `total`, so the list resets to page 1 when the realm changes.
// ---------------------------------------------------------------------------

const REALM_META = {
  intl: { label: '国际版', suffix: 'Global' },
  cn: { label: '国内版', suffix: 'China' },
}

function realmLabel(realm) {
  const meta = REALM_META[str(realm)]
  return meta ? `${meta.label} (${meta.suffix})` : (str(realm) || '未知版本')
}

function realmShort(realm) {
  const meta = REALM_META[str(realm)]
  return meta ? meta.label : (str(realm) || '未知版本')
}

/** Fold one realm's accounts and keys into the numbers its card shows. */
function realmSummary(realm, accounts, apiKeys) {
  const rows = arr(accounts).filter(row => str(obj(row).realm) === realm)
  let remainReady = 0
  let remainAll = 0
  let ready = 0
  let total = 0
  let domain = ''
  for (const row of rows) {
    const account = obj(row)
    total += 1
    if (!domain && str(account.domain)) domain = str(account.domain)
    const remain = Number(obj(account.credits).remain)
    if (!Number.isFinite(remain)) continue
    remainAll += remain
    if (accountState(account).tone === 'ok') {
      remainReady += remain
      ready += 1
    }
  }
  // A key with no realm restriction serves every realm.
  const keys = arr(apiKeys)
    .filter(entry => obj(entry).enabled !== false)
    .filter(entry => {
      const keyRealm = str(obj(entry).realm)
      return keyRealm === realm || keyRealm === '' || keyRealm === 'all'
    })
  return {
    realm,
    total,
    ready,
    remainReady,
    remainAll,
    domain: domain || '—',
    keys: keys.length,
  }
}

function OverviewModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000

  /** '' means "follow the gateway's default exit"; shared with 网关, which reads the
   *  same value to decide which model catalog to show. */
  const view = str(p.realmView)
  const setView = p.setRealmView || (() => {})
  const [page, setPage] = React.useState(1)
  /** The request list opens at 10 rows; the segmented control offers more. */
  const [limit, setLimit] = React.useState(10)
  const [outcome, setOutcome] = React.useState('')
  const [accountFilter, setAccountFilter] = React.useState('')
  const [modelFilter, setModelFilter] = React.useState('')
  const [keyFilter, setKeyFilter] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')

  const status = useLoader(fetchStatus, [], pollMs * 2)
  const realmInfo = useLoader(async () => (await gwData('/realm')).payload, [], pollMs * 4)
  const accounts = useLoader(async () => (await gwData('/accounts', { query: { realm: 'all' } })).payload, [], pollMs * 3)
  const settings = useLoader(async () => (await gwData('/settings')).payload, [], pollMs * 6)
  const analytics = useLoader(async () => {
    const [intl, cn] = await Promise.all([
      gwData('/usage/analytics', { query: { realm: 'intl' } }),
      gwData('/usage/analytics', { query: { realm: 'cn' } }),
    ])
    return { intl: intl.payload, cn: cn.payload }
  }, [], pollMs * 3)

  const defaultRealm = str(realmInfo.data && realmInfo.data.current)
    || str(obj(obj(status.data).gateway).health).realm
    || 'intl'
  const activeRealm = view || defaultRealm
  /** The exit the button offers: the opposite of the *default*, not of the view. */
  const exitTarget = defaultRealm === 'cn' ? 'intl' : 'cn'

  const recent = useLoader(async () => {
    const query = { realm: activeRealm, limit, page }
    if (outcome) query.outcome = outcome
    if (accountFilter) query.account = accountFilter
    if (modelFilter) query.model = modelFilter
    if (keyFilter) query.key = keyFilter
    return (await gwData('/usage/recent', { query })).payload
  }, [activeRealm, limit, page, outcome, accountFilter, modelFilter, keyFilter], 0)

  // Page N of one realm means nothing to the other, so switching resets the list.
  React.useEffect(() => {
    setPage(1)
    setAccountFilter('')
    setModelFilter('')
    setKeyFilter('')
  }, [activeRealm])

  const apiKeys = arr(settings.data && settings.data.api_keys)
  const accountRows = arr(accounts.data && accounts.data.accounts)
  const summaries = {
    intl: realmSummary('intl', accountRows, apiKeys),
    cn: realmSummary('cn', accountRows, apiKeys),
  }

  const nicknameOf = React.useMemo(() => {
    const map = new Map()
    for (const row of accountRows) {
      const account = obj(row)
      if (str(account.uid)) map.set(str(account.uid), str(account.nickname) || str(account.uid).slice(0, 8))
    }
    return map
  }, [accountRows])

  const activeAnalytics = obj(analytics.data && analytics.data[activeRealm])
  const summary = obj(obj(activeAnalytics.summary).all_time)
  const rate = num(activeAnalytics.usd_cny) > 0 ? num(activeAnalytics.usd_cny) : 7.1
  const requests = num(summary.requests)
  const errors = num(summary.errors)
  const successRate = requests > 0 ? Math.max(0, (requests - errors) / requests) : null
  const costCny = num(summary.cost_cny)
  const costUsd = rate > 0 ? costCny / rate : null

  const pageRows = arr(recent.data && recent.data.rows)
  const totalRows = num(recent.data && recent.data.total)
  const totalPages = num(recent.data && recent.data.total_pages) || 1
  const totalExact = recent.data ? recent.data.total_exact !== false : true
  const scanned = recent.data ? recent.data.scanned : null

  // The gateway's account/model filters run server-side, but a free-text search
  // has no server counterpart, so it narrows the page in the browser.
  const visibleRows = React.useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return pageRows
    return pageRows.filter(row => {
      const item = obj(row)
      const name = nicknameOf.get(str(item.account)) || ''
      const hay = [str(item.model), str(item.account), name, str(item.key_name), str(item.key)].join(' ').toLowerCase()
      return hay.includes(needle)
    })
  }, [pageRows, search, nicknameOf])

  const accountOptions = React.useMemo(
    () => summaries[activeRealm] ? accountRows
      .filter(row => str(obj(row).realm) === activeRealm)
      .map(row => ({ uid: str(obj(row).uid), name: str(obj(row).nickname) || str(obj(row).uid).slice(0, 8) }))
      .filter(item => item.uid) : [],
    [accountRows, activeRealm, summaries],
  )

  const modelOptions = React.useMemo(() => {
    const models = new Set()
    for (const row of pageRows) if (str(obj(row).model)) models.add(str(obj(row).model))
    return [...models].sort()
  }, [pageRows])

  // `/usage/recent?key=` matches the row's `key` field, which is the masked key
  // id — not `key_name`. The dropdown must therefore submit the id and may only
  // *display* the readable name.
  const keyOptions = React.useMemo(() => {
    const seen = new Map()
    for (const row of pageRows) {
      const item = obj(row)
      const id = str(item.key)
      if (!id || seen.has(id)) continue
      seen.set(id, str(item.key_name) || id)
    }
    return [...seen.entries()].map(([id, label]) => ({ id, label }))
  }, [pageRows])

  async function act(label, path, body) {
    setBusy(label)
    setNotice(null)
    try {
      const result = await gwAction(path, body)
      setNotice(actionNotice(label, result))
      if (result.ok) await Promise.all([realmInfo.reload(), status.reload()])
    } catch (error) {
      setNotice({ tone: 'bad', text: `${label}失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /**
   * Re-read every account's balance.
   *
   * The realm cards below sum `credits.remain` out of `/accounts`, which serves the
   * snapshot the gateway last took. Nothing on this page writes a balance, so a
   * number here only moves when something asks for a refresh — this button is that
   * ask, and it reports what actually changed.
   */
  async function refreshAllCredits() {
    const uids = accountRows.map(row => str(obj(row).uid)).filter(Boolean)
    if (uids.length === 0) {
      setNotice({ tone: 'warn', text: '网关没有返回任何账号' })
      return
    }
    setBusy('刷新积分')
    setNotice(null)
    try {
      const before = creditSnapshot(accountRows)
      const outcome = await refreshCredits(uids)
      if (!outcome.ok) {
        setNotice({ tone: outcome.busy ? 'warn' : 'bad', text: outcome.message })
        return
      }
      const movement = creditMovement(before, outcome.accounts, uids)
      const label = creditDeltaLabel(movement)
      await Promise.all([accounts.reload(), status.reload()])
      setNotice({
        tone: 'ok',
        text: label
          ? `已刷新 ${uids.length} 个账号的积分：${label}`
          : `已刷新 ${uids.length} 个账号的积分（余额无变化）`,
      })
    } catch (error) {
      setNotice({ tone: 'bad', text: `刷新积分失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /**
   * Choose a realm: switch the gateway's default exit AND the view.
   *
   * The exit is server-side state, so the local view only moves once the gateway
   * accepted the switch; otherwise the two would disagree and the 网关默认出口
   * panel would contradict the highlighted card.
   */
  async function selectRealm(realm) {
    if (realm === defaultRealm) {
      setView(realm)
      return
    }
    setBusy(`切换出口 ${realm}`)
    setNotice(null)
    try {
      const result = await gwAction('/realm', { realm })
      if (!result.ok) {
        setNotice({ tone: 'bad', text: `切换默认出口失败：${result.message}` })
        return
      }
      setView(realm)
      setNotice({ tone: 'ok', text: `默认出口已切换到${realmShort(realm)}` })
      await Promise.all([realmInfo.reload(), status.reload(), analytics.reload()])
    } catch (error) {
      setNotice({ tone: 'bad', text: `切换默认出口失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  function clearFilters() {
    setOutcome('')
    setAccountFilter('')
    setModelFilter('')
    setKeyFilter('')
    setSearch('')
    setPage(1)
  }

  const filtersActive = Boolean(outcome || accountFilter || modelFilter || keyFilter || search)
  const gateway = obj(obj(status.data).gateway)
  const activeInfo = summaries[activeRealm]

  /** One clickable realm card. Choosing a realm is what switches the gateway's
   *  default exit — the card is the exit selector, not just a view filter — so the
   *  "网关默认出口" panel below always agrees with the card that is highlighted. */
  function realmCard(realm) {
    const info = summaries[realm]
    const selected = realm === activeRealm
    const isDefault = realm === defaultRealm
    return h('button', {
      key: realm,
      type: 'button',
      className: 'wbx-realm-card',
      'data-selected': selected ? 'true' : 'false',
      'aria-pressed': selected ? 'true' : 'false',
      title: selected ? '当前视图与默认出口' : `切换默认出口到${realmShort(realm)}并查看其请求`,
      'aria-busy': busy === `切换出口 ${realm}`,
      onClick: () => selectRealm(realm),
    },
      h('div', { className: 'wbx-realm-head' },
        h('span', { className: 'wbx-realm-name', 'data-realm': realm }, realmLabel(realm)),
        h('span', { className: 'wbx-realm-domain' }, info.domain),
        isDefault ? h('span', { className: 'wbx-flag', 'data-tone': 'ok' }, '默认出口') : null,
        selected ? h('span', { className: 'wbx-flag', 'data-tone': 'accent' }, '当前视图') : null,
      ),
      h('div', { className: 'wbx-realm-foot' },
        h('span', { className: 'wbx-realm-k' }, '可用'),
        h('span', { className: 'wbx-realm-v' }, fmtCredits(info.remainReady)),
        h('span', { className: 'wbx-realm-of' }, `/ ${fmtCredits(info.remainAll)} 总积分`),
        h('span', { className: 'wbx-realm-sep' }, '·'),
        h('span', { className: 'wbx-realm-accts' },
          h('b', null, `${fmtInt(info.ready)}/${fmtInt(info.total)}`), ' 账号'),
        h('span', { className: 'wbx-flag', 'data-tone': 'accent' }, `${fmtInt(info.keys)} 个 Key`),
      ),
    )
  }

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    gateway.reachable === false
      ? h(Notice, { tone: 'bad' },
          `网关离线：${str(gateway.error) || '端口未监听。'}请在「设置 → 网关进程」启动，或检查网关地址。`)
      : null,

    h('div', { className: 'wbx-overview-bar' },
      h('span', { className: 'wbx-overview-bar-text' },
        '账号积分是网关快照，签到 / 任务只会改动上游余额，本页不会自己变；',
        '每次签到或任务动作都会自动刷新所涉账号，也可在这里手动刷新全部。'),
      h('span', { className: 'wbx-overview-bar-stamp' },
        '快照于 ', h('b', null, creditSnapshotStamp(creditSnapshot(accountRows)) || '—')),
      h(Btn, {
        mini: true,
        busy: busy === '刷新积分',
        title: '向网关为全部账号重新读取一次积分余额',
        onClick: refreshAllCredits,
      }, '刷新积分')),

    h('div', { className: 'wbx-realm-cards' },
      realmCard('intl'),
      realmCard('cn'),

      h('div', { className: 'wbx-realm-card wbx-realm-card--exit' },
        h('div', { className: 'wbx-realm-head' },
          h('span', { className: 'wbx-realm-exit-k' }, '网关默认出口'),
          h('span', { className: 'wbx-flag', 'data-tone': 'ok' }, `${fmtInt(activeInfo ? activeInfo.keys : 0)} 个 Key 生效`),
        ),
        h('div', { className: 'wbx-exit-current' },
          h('span', { className: 'wbx-exit-dot', 'data-realm': defaultRealm }),
          realmLabel(defaultRealm)),
        h(Btn, {
          mini: true,
          className: 'wbx-exit-btn',
          busy: busy === `切换出口 ${exitTarget}`,
          onClick: () => selectRealm(exitTarget),
        }, `切换默认出口为【${realmShort(exitTarget)}】`),
        h('p', { className: 'wbx-muted' }, '切换只影响后续调度；已在飞行中的请求不受影响。'),
      ),
    ),

    h('div', { className: 'wbx-metric-row' },
      h('div', { className: 'wbx-metric-cell' },
        h('p', { className: 'wbx-metric-k' }, `网关调用量（${realmShort(activeRealm)}）`),
        h('div', { className: 'wbx-metric-v' }, fmtInt(requests), h('span', { className: 'wbx-metric-unit' }, '次')),
      ),
      h('div', { className: 'wbx-metric-cell' },
        h('p', { className: 'wbx-metric-k' }, `积分消耗（${realmShort(activeRealm)}）`),
        h('div', { className: 'wbx-metric-v' }, fmtCredits(summary.credit), h('span', { className: 'wbx-metric-unit' }, '积分')),
        costCny > 0
          ? h('p', { className: 'wbx-metric-s' },
              `估算价值：¥${costCny.toLocaleString(LOCALE, { maximumFractionDigits: 2 })} / $${num(costUsd).toLocaleString(LOCALE, { maximumFractionDigits: 2 })}`)
          : null,
      ),
      h('div', { className: 'wbx-metric-cell' },
        h('p', { className: 'wbx-metric-k' }, `请求成功率（${realmShort(activeRealm)}）`),
        h('div', {
          className: 'wbx-metric-v',
          'data-tone': successRate === null ? undefined : (successRate < 0.9 ? 'warn' : 'ok'),
        }, successRate === null ? '—' : fmtPct(successRate)),
        errors > 0 ? h('p', { className: 'wbx-metric-s' }, `${fmtInt(errors)} 次未成功`) : null,
      ),
    ),

    h(Card, {
      title: '请求列表',
      sub: h('span', null,
        `（${realmShort(activeRealm)}）`,
        h('b', { className: 'wbx-req-total' },
          totalExact ? `第 ${fmtInt(page)} 页 / 共 ${fmtInt(totalRows)} 条` : `已扫描 ${fmtInt(scanned)} 行 · 命中 ${fmtInt(totalRows)} 条`)),
      side: h('div', { className: 'wbx-row' },
        h('span', { className: 'wbx-muted' }, '显示条数：'),
        h('div', { className: 'wbx-segmented' },
          [10, 20, 50, 100].map(size => h('button', {
            key: size,
            type: 'button',
            className: 'wbx-seg',
            'data-selected': limit === size ? 'true' : 'false',
            'aria-pressed': limit === size ? 'true' : 'false',
            onClick: () => { setLimit(size); setPage(1) },
          }, String(size)))),
        h(Btn, { mini: true, busy: recent.loading, onClick: () => recent.reload() }, '刷新')),
    },
      h('div', { className: 'wbx-filter-bar' },
        h('input', {
          className: 'wbx-input wbx-filter-search',
          placeholder: '搜索模型、账号或 API Key',
          value: search,
          onChange: event => setSearch(event.target.value),
        }),
        h('select', {
          className: 'wbx-select',
          value: outcome,
          onChange: event => { setOutcome(event.target.value); setPage(1) },
        },
          h('option', { value: '' }, '全部结果'),
          h('option', { value: 'completed' }, '成功'),
          h('option', { value: 'failed' }, '失败'),
          h('option', { value: 'upstream_aborted' }, '上游中断'),
          h('option', { value: 'client_aborted' }, '客户端取消')),
        h('select', {
          className: 'wbx-select',
          value: accountFilter,
          onChange: event => { setAccountFilter(event.target.value); setPage(1) },
        },
          h('option', { value: '' }, '全部账号'),
          accountOptions.map(item => h('option', { key: item.uid, value: item.uid }, item.name))),
        h('select', {
          className: 'wbx-select',
          value: modelFilter,
          onChange: event => { setModelFilter(event.target.value); setPage(1) },
        },
          h('option', { value: '' }, '全部模型'),
          modelOptions.map(value => h('option', { key: value, value }, value))),
        h('select', {
          className: 'wbx-select',
          value: keyFilter,
          onChange: event => { setKeyFilter(event.target.value); setPage(1) },
        },
          h('option', { value: '' }, '全部 Key'),
          keyOptions.map(item => h('option', { key: item.id, value: item.id }, item.label))),
        h('span', { className: 'wbx-muted' }, `当前页 ${visibleRows.length} 条`),
        filtersActive
          ? h(Btn, { mini: true, variant: 'quiet', onClick: clearFilters }, '清除筛选')
          : null,
      ),

      recent.error ? h(Notice, { tone: 'bad' }, recent.error) : null,
      recent.loading && pageRows.length === 0 ? h(Skeleton, { rows: 5 }) : null,
      !recent.loading && totalRows === 0
        ? h(Empty, null, `${realmShort(activeRealm)}还没有请求记录`)
        : pageRows.length > 0 && visibleRows.length === 0
          ? h(Empty, null, '本页没有匹配的请求；试试清除筛选或翻页')
          : null,

      visibleRows.length > 0
        ? h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table wbx-table--req' },
              h('thead', null, h('tr', null,
                h('th', null, '时间'), h('th', null, '模型'), h('th', null, '账号'),
                h('th', null, 'Key'), h('th', null, '出口'), h('th', { className: 'wbx-num' }, '入/出'),
                h('th', { className: 'wbx-num' }, '缓存'), h('th', { className: 'wbx-num' }, '积分'),
                h('th', { className: 'wbx-num' }, '耗时'), h('th', null, '结果'))),
              h('tbody', null, visibleRows.map((row, index) => {
                const item = obj(row)
                const accountName = nicknameOf.get(str(item.account)) || str(item.account).slice(0, 8)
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
                  h('td', { title: str(item.account) }, accountName || '—'),
                  h('td', { title: str(item.key_name) || str(item.key) }, str(item.key_name) || str(item.key) || '—'),
                  h('td', { title: str(item.proxy_exit) }, str(item.proxy_exit) || '—'),
                  h('td', { className: 'wbx-num' },
                    `${fmtCompact(item.prompt_tokens)} / ${fmtCompact(item.completion_tokens)}`),
                  h('td', { className: 'wbx-num' },
                    num(item.cached_tokens) > 0 ? fmtCompact(item.cached_tokens) : '—'),
                  h('td', { className: 'wbx-num' },
                    num(item.credit) > 0 ? fmtCredits(item.credit) : '—'),
                  h('td', { className: 'wbx-num' },
                    item.elapsed_ms ? fmtInt(item.elapsed_ms) : '—'),
                  h('td', null, h(Chip, { tone: outcomeTone(item.outcome) }, outcomeLabel(item.outcome))))
              }))))
        : null,

      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, disabled: page <= 1, onClick: () => setPage(1) }, '首页'),
        h(Btn, { mini: true, disabled: page <= 1, onClick: () => setPage(Math.max(1, page - 1)) }, '上一页'),
        h('span', { className: 'wbx-muted' }, `第 ${fmtInt(page)} / ${fmtInt(totalPages)} 页`),
        h(Btn, { mini: true, disabled: page >= totalPages, onClick: () => setPage(page + 1) }, '下一页'),
        h(Btn, { mini: true, disabled: page >= totalPages, onClick: () => setPage(totalPages) }, '末页'),
      ),
    ),
  )
}
