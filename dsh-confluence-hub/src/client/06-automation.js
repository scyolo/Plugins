// ---------------------------------------------------------------------------
// 自动化
//
// Two halves, matching the gateway's own automation page:
//   国际版每日签到 — per-day lightweight conversation / web-channel check-in that
//                    triggers the official daily-activity Bonus Pack (+30/+50)
//   国内版每日福利  — Buddy 加油站签到、猫猫旅行、连登管家与抽奖、夜猫子任务
// plus 一次性 / 活动福利 below them.
//
// Every number is read from the gateway. The two "累计/已获取" totals are computed
// with the exact rules the gateway's own page uses:
//   cn    → `/accounts/credits/grants` rows of realm cn whose grant_reason mentions
//           签到/成长/活动/裂变, or whose package name mentions 裂变; sum of `size`
//   intl  → rows of realm intl that are a Bonus Pack or an activity grant
// A value the gateway does not report is shown as "—" rather than invented.
//
// Balances are a snapshot the gateway only re-reads on an explicit refresh, and the
// daily-benefit routes do not refresh it (unlike `/tasks/run`, which refreshes each
// account itself). Every action here therefore ends with a balance refresh of the
// accounts it touched — see `settleCredits` in 01-base.js. Without that step a
// sign-in left the panel showing the balance from before the sign-in, which reads
// as "签到成功但积分没变".
// ---------------------------------------------------------------------------

const TASK_STATUS_LABELS = {
  claimed: '已领取',
  not_accepted: '未接收',
  locked: '未解锁',
  available: '可完成',
  done: '已完成',
  pending: '进行中',
}

function taskStatusLabel(status) {
  const text = str(status).toLowerCase()
  return TASK_STATUS_LABELS[text] || text || '—'
}

/** `600` seconds → `10m00s`, the way the gateway's own status line writes it. */
function fmtBudget(seconds) {
  const total = Math.max(0, Math.round(num(seconds)))
  if (!total) return '—'
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${minutes}m${String(rest).padStart(2, '0')}s`
}

/** Local calendar day as `YYYY-MM-DD`, for comparing a stored timestamp. */
function localDay(value) {
  const text = str(value)
  if (!text) return ''
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? match[0] : ''
}

function todayKey() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/**
 * 已获取福利总积分 — the gateway's own filter, applied to /accounts/credits/grants.
 *
 * The CN rule reads `grant_reason`, which the upstream fills in. The intl payload
 * carries no such field — an intl Bonus Pack comes back as `name: 'Bonus Pack'`
 * with `grant_reason: 'Campaign gift'` — so only the package name identifies the
 * daily-activity reward there. Matching on an inference field the payload never
 * contains made the intl total permanently zero.
 */
function welfareTotal(rows, realm) {
  const wanted = arr(rows).map(obj).filter(row => str(row.realm) === realm)
  if (realm === 'intl') {
    return wanted
      .filter(row => str(row.name) === 'Bonus Pack' || str(row.grant_reason).includes('活跃'))
      .reduce((sum, row) => sum + num(row.size), 0)
  }
  return wanted
    .filter(row => {
      const reason = str(row.grant_reason)
      const name = str(row.name)
      return ['签到', '成长', '活动', '裂变'].some(token => reason.includes(token)) || name.includes('裂变')
    })
    .reduce((sum, row) => sum + num(row.size), 0)
}

/**
 * How many more days the growth streak needs for its next tier, or null.
 *
 * `summary` carries `tiers` (7d/14d/28d) but not the upstream
 * `next_tier_remaining`; deriving it from the tier list keeps the tile honest
 * without guessing at the gateway's internal field names.
 */
function firstTierRemaining(summary, days) {
  if (days === null || days === undefined) return null
  const tiers = arr(obj(summary).tiers)
    .map(row => num(obj(row).days))
    .filter(value => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b)
  const next = tiers.find(value => value > days)
  return next === undefined ? null : next - days
}

/**
 * The label of the next unredeemed tier ("7d" / "14d" / "28d"), or '首档'.
 *
 * Tiers come from `summary.tiers` as `{tier, days, ...}`; sorting by `days` and
 * taking the first one above the current streak gives the tier the sub-line is
 * counting towards, so it names the real tier instead of a hard-coded guess.
 */
function firstTierLabel(summary, days) {
  if (days === null || days === undefined) return '首档'
  const next = arr(obj(summary).tiers)
    .map(row => ({ label: str(obj(row).tier), days: num(obj(row).days) }))
    .filter(item => Number.isFinite(item.days) && item.days > days)
    .sort((a, b) => a.days - b.days)[0]
  return next && next.label ? `${next.label}` : '首档'
}

/** A big labelled tile, used across all sections. */
function AutoTile(props) {
  const p = props || {}
  return h('div', { className: 'wbx-auto-tile', 'data-tone': p.tone || undefined, title: p.title || undefined },
    h('p', { className: 'wbx-auto-tile-k' }, p.label || ''),
    h('div', { className: 'wbx-auto-tile-v', 'data-tone': p.tone || undefined }, p.value),
    p.sub ? h('p', { className: 'wbx-auto-tile-s' }, p.sub) : null)
}

/**
 * Cat travel state, with the gateway page's precedence and a bit more detail.
 *
 * Order matters: a cat that is out travelling or has arrived keeps that label even
 * once today's quota is spent — checking the daily cap first would report a
 * travelling cat as "today done" and hide the reward waiting to be collected.
 *
 * `arrive_at` / `server_now` are epoch seconds, so the remaining time is measured
 * against the gateway's clock, not the browser's.
 */
function catTravelState(travel) {
  const t = obj(travel)
  const state = str(t.state)
  const reward = num(t.reward_credit)
  const now = num(t.server_now)
  const arrive = num(t.arrive_at)
  const remaining = arrive > 0 && now > 0 ? Math.max(0, arrive - now) : 0
  const clockOf = epochSeconds => {
    const date = new Date(epochSeconds * 1000)
    if (Number.isNaN(date.getTime())) return ''
    try {
      return date.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hour12: false })
    } catch {
      return ''
    }
  }

  if (state === 'arrived') {
    return {
      label: '待领奖',
      tone: 'warn',
      detail: reward > 0 ? `奖励 +${fmtInt(reward)} 积分，点「猫猫旅行」领取` : '奖励待领取',
      buttonHint: '领取旅行奖励',
    }
  }
  if (state === 'traveling') {
    const parts = []
    if (remaining > 0) {
      const at = clockOf(arrive)
      parts.push(at ? `预计 ${at} 归来 · 剩余 ${fmtDuration(remaining)}` : `剩余 ${fmtDuration(remaining)}`)
    } else {
      parts.push('预计稍后归来')
    }
    // `location` is an object ({id, code, name, duration_hours}) on the current
    // gateway, not a string — `str(object)` stringifies it to "[object Object]".
    const place = str(obj(t.location).name) || str(t.location)
    if (place && place !== '[object Object]') parts.push(`目的地 ${place}`)
    return { label: '旅行中', tone: 'accent', detail: parts.join(' · '), buttonHint: '查看到达并结算' }
  }
  if (t.daily_limit_reached === true) {
    return { label: '今日已完成', tone: 'ok', detail: '今日旅行额度已用完 · 次日 00:00 刷新', buttonHint: '今日额度已用完' }
  }
  const hours = num(t.duration_hours)
  return {
    label: '在家待命',
    tone: 'accent',
    detail: hours > 0 ? `随时可出发 · 行程约 ${hours} 小时` : '随时可出发旅行',
    buttonHint: '出发旅行',
  }
}

/** One row of the one-time / campaign task table. */
function TaskRow(props) {
  const p = props || {}
  const item = obj(p.task)
  const status = str(item.status)
  const claimed = status === 'claimed'
  const code = str(item.task_code)
  const needsReal = item.unforgeable === true && num(item.current) < num(item.target)

  const rewards = []
  if (num(item.reward_credit) > 0) rewards.push(`+${fmtInt(item.reward_credit)} 积分`)
  if (num(item.reward_energy) > 0) rewards.push(`+${fmtInt(item.reward_energy)} 能量`)

  const claimHint = needsReal
    ? '必须真实完成（如关注公众号满 24 小时），插件不会模拟'
    : (p.canClaim ? '领取该任务奖励' : '领取需要先选择一个具体账号')

  return h('tr', null,
    h('td', null,
      h('div', { className: 'wbx-task-name' },
        h('b', null, str(item.name) || code || '—'),
        h('span', { className: 'wbx-mono' }, code))),
    h('td', { className: 'wbx-cell-wrap' }, str(item.description) || '—'),
    h('td', { className: 'wbx-num' },
      h('b', null, `${fmtInt(item.current)} / ${fmtInt(item.target)}`)),
    h('td', { className: 'wbx-num' },
      h('span', { className: 'wbx-reward' }, rewards.join(' ') || '—')),
    h('td', null,
      h('span', {
        className: 'wbx-badge-soft',
        'data-tone': claimed ? 'ok' : (status === 'locked' ? 'idle' : 'warn'),
        title: str(item.reason) || undefined,
      }, taskStatusLabel(status))),
    h('td', null,
      claimed
        ? h('span', { className: 'wbx-muted' }, '—')
        : h(Btn, {
            mini: true,
            busy: p.busy === `领取 ${code}`,
            disabled: needsReal || !code || p.canClaim !== true,
            title: claimHint,
            onClick: () => p.onClaim && p.onClaim(str(item.uid), code),
          }, '领取')))
}

/** One daily-activity receipt as a sentence (`/accounts/daily-chat`). */
function dailyChatReceiptText(receipt) {
  const item = obj(receipt)
  const who = str(item.nickname) || shortId(item.uid) || '账号'
  if (item.ok === true) return `${who}: ${str(item.msg) || '打卡成功'}`
  return `${who}: ${str(item.error) || str(item.msg) || '打卡失败'}`
}

function AutomationModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [taskAccount, setTaskAccount] = React.useState('all')
  const [autoClaim, setAutoClaim] = React.useState(true)
  const [runLog, setRunLog] = React.useState([])

  const scheduler = useLoader(async () => (await gwData('/scheduler')).payload, [], pollMs * 2)
  const tasks = useLoader(async () => {
    const query = taskAccount === 'all' ? {} : { uid: taskAccount }
    return (await gwData('/tasks', { query })).payload
  }, [taskAccount], pollMs * 3)
  const accounts = useLoader(async () => (await gwData('/accounts', { query: { realm: 'all' } })).payload, [], pollMs * 3)
  const grants = useLoader(async () => (await gwData('/accounts/credits/grants')).payload, [], pollMs * 10)
  const settings = useLoader(async () => (await gwData('/settings')).payload, [], pollMs * 10)

  const schedulerData = obj(scheduler.data)
  const dailyChat = obj(schedulerData.daily_chat)
  const taskRows = arr(tasks.data && tasks.data.tasks)
  const summary = obj(tasks.data && tasks.data.summary)
  const taskAccounts = arr(tasks.data && tasks.data.accounts)
  const travel = obj(summary.travel)
  const catState = catTravelState(travel)
  const tierStatuses = obj(summary.tier_statuses)
  const allAccounts = arr(accounts.data && accounts.data.accounts)
  const grantRows = arr(grants.data && grants.data.rows)
  const settingsData = obj(settings.data)

  // --- 国际版：活跃签到 -----------------------------------------------------
  const intlAccounts = allAccounts.filter(row => str(obj(row).realm) === 'intl' && obj(row).canDailyChat !== false)
  const today = todayKey()
  const intlDone = intlAccounts.filter(row => localDay(obj(row).lastDailyChat) === today)
  const intlPending = intlAccounts.filter(row => localDay(obj(row).lastDailyChat) !== today)
  const slots = arr(dailyChat.times)
  const slotsDone = arr(dailyChat.done_slots).length
  const slotsTotal = slots.length
  const slotsComplete = slotsTotal > 0 && slotsDone >= slotsTotal
  const preferFlash = settingsData.daily_chat_prefer_flash === true

  // --- 国内版：每日福利 -----------------------------------------------------
  const checkedIn = taskAccounts.filter(row => obj(row).checkin_today === true).length
  const checkinTotal = taskAccounts.length
  const checkinCredit = taskAccounts.reduce((sum, row) => sum + num(obj(row).checkin_credit), 0)

  const cnWelfare = welfareTotal(grantRows, 'cn')
  const intlWelfare = welfareTotal(grantRows, 'intl')

  const claimedCount = taskRows.filter(row => str(obj(row).status) === 'claimed').length
  const claimableCredit = taskRows
    .filter(row => str(obj(row).status) !== 'claimed')
    .reduce((sum, row) => sum + num(obj(row).reward_credit), 0)
  const unforgeableCount = taskRows
    .filter(row => obj(row).unforgeable === true && str(obj(row).status) !== 'claimed')
    .length

  // --- 连续登录天数：两套不同的口径，必须分开显示 -----------------------------
  //
  // These are two independent programs, and conflating them is how this number went
  // wrong in both directions:
  //
  //   成长计划连登  `/tasks.summary.streak_days` — the growth system's own streak. It
  //                is what the 7d/14d/28d 连登档位 is redeemed against, so the tier
  //                status and this number must come from the same snapshot. 0 really
  //                does mean "no growth streak"; it is not a failure placeholder
  //                (verified: the gateway logs no `growth/streak query failed`, and
  //                the per-account energy in the same payload differs — 0/8/3/8 — so
  //                the growth endpoints answered).
  //   加油站签到连签 `credits.checkin.streak_days` on `GET /accounts` — the Buddy
  //                加油站 sign-in streak, a different reward program. It is the
  //                number a user recognises from "连续 43 天", and it never belongs in
  //                the 连登档位 tile.
  //
  // So both are shown, each labelled for what it measures. Neither is ever hidden: an
  // account without a check-in snapshot yields null and simply drops out of the
  // per-account breakdown.
  const checkinStreakRows = allAccounts
    // This card is 国内版每日福利 — the growth rewards are CN-only, and an intl account
    // that happens to carry a streak must not inflate the number shown here.
    .filter(row => str(obj(row).realm) === 'cn')
    .map(row => {
      const account = obj(row)
      const checkin = obj(obj(account.credits).checkin)
      const days = Number(checkin.streak_days)
      return {
        uid: str(account.uid),
        name: str(account.nickname) || shortId(account.uid) || '账号',
        days: Number.isFinite(days) && days >= 0 ? days : null,
      }
    })
    .filter(item => item.days !== null)
    .sort((a, b) => b.days - a.days)

  /** The account the task scope points at, when it is a single account. */
  const scoped = taskAccount !== 'all'
  const checkinScope = scoped
    ? checkinStreakRows.find(item => item.uid === taskAccount) || null
    : null
  const checkinMax = checkinStreakRows.length > 0 ? checkinStreakRows[0].days : null
  const checkinStreakValue = scoped
    // A scoped account with no snapshot must read as unknown — falling back to the
    // pool maximum here would attribute another account's streak to this one.
    ? (checkinScope ? `${fmtInt(checkinScope.days)} 天` : '—')
    : (checkinMax === null ? '—' : `最长 ${fmtInt(checkinMax)} 天`)
  const checkinStreakSub = scoped
    ? (checkinScope ? '该账号的 Buddy 加油站签到连签' : '该账号还没有签到快照（刷新积分后出现）')
    : (checkinStreakRows.length > 0
        ? `账号间：${checkinStreakRows.map(item => fmtInt(item.days)).join(' / ')}`
        : '账号还没有签到快照（刷新积分后出现）')
  const checkinStreakTitle = checkinStreakRows.length > 0
    ? checkinStreakRows.map(item => `${item.name}: ${fmtInt(item.days)} 天`).join('\n')
    : undefined

  /**
   * 成长计划连登 — the growth system's own streak, from `/tasks.summary`.
   *
   * It resets with the calendar month (the upstream payload carries
   * `month_total_days` and `remaining_days`, and on 2026-12-01 it read
   * `days: 1, month_total_days: 1` while the 热度图 still held 24 straight days of
   * activity). So a small number here is expected on the 1st of a month — it is not
   * lost data, and the tile says so instead of leaving the user to guess.
   *
   * A 23-day streak the user remembers is the OTHER program:
   * `加油站签到连签` (credits.checkin.streak_days), shown beside it.
   */
  const growthStreak = summary.streak_days === undefined || summary.streak_days === null
    ? null
    : num(summary.streak_days)
  const growthTierRemaining = firstTierRemaining(summary, growthStreak)
  const nextTierLabel = firstTierLabel(summary, growthStreak)
  const monthStart = new Date()
  const isEarlyMonth = monthStart.getDate() <= 3
  const growthStreakSub = growthStreak === null
    ? '网关未报告'
    : (growthTierRemaining !== null && growthTierRemaining > 0
        ? `再连登 ${fmtInt(growthTierRemaining)} 天解锁 ${nextTierLabel} 连登奖励`
        : '已解锁连登档位，可在「连登管家与抽奖」兑换')
  /** Only shown in the first days of a month, where a reset is the likely reading. */
  const growthStreakTitle = isEarlyMonth
    ? '成长计划连登按自然月重新计数：每月 1 日起从 0 开始，上月的天数不会延续到这里。\n跨月不清零的连续签到天数见旁边的「加油站签到连签」。'
    : 'WorkBuddy 成长计划连续登录活跃天数；达到 7/14/28 天可兑换连登奖励。'

  const accountScope = taskAccount === 'all' ? {} : { uid: taskAccount }
  const reloadAll = [tasks.reload, scheduler.reload, accounts.reload, grants.reload]

  /**
   * Run one gateway action, then make the balance agree with it.
   *
   * `options.settle` names the accounts whose balance this action can move. When it
   * is a function it is called with the action's payload, so a route that decided
   * its own target set (`/accounts/checkin` with no uid, `/accounts/daily-chat` with
   * no uids) is settled for exactly the accounts it actually touched.
   *
   * The receipt is reported per account: a sign-in the upstream answered with
   * "今天已签到" granted nothing, and saying "签到成功" there would imply a reward
   * that never arrived.
   */
  async function act(label, path, body, reloads, options) {
    const opts = options || {}
    setBusy(label)
    setNotice(null)
    try {
      // Snapshot the balance before the action, so the refresh below can say how
      // much actually moved rather than only that a refresh happened.
      const before = creditSnapshot(allAccounts)
      const result = await gwAction(path, body)
      const logs = arr(obj(result.payload).logs)
      if (logs.length > 0) setRunLog(prev => [...prev, ...logs.map(str)].slice(-400))
      else if (!result.ok) setRunLog(prev => [...prev, `[${label}] ${result.message}`].slice(-400))

      if (!result.ok) {
        setNotice(actionNotice(label, result))
        return
      }

      const receipts = arr(obj(result.payload).results)
      const settleUids = typeof opts.settle === 'function'
        ? arr(opts.settle(result.payload))
        : arr(opts.settle)
      // Only the accounts the action could have moved; `settleCredits` reloads the
      // loaders either way, and returns an empty message when there was nothing to
      // refresh — so a route that cannot change a balance still repaints once.
      const settle = await settleCredits({ uids: settleUids, before, reloads: reloads || reloadAll })

      const lines = []
      const summaryLine = receipts.length > 0 && opts.receiptOf
        ? receipts.map(opts.receiptOf).join('；')
        : result.message
      if (summaryLine) lines.push(summaryLine)
      if (settle.message) lines.push(settle.message)

      // A benefit that granted nothing (already signed in, nothing to claim) is not
      // a success worth a green banner; it is the honest "nothing to do today". An
      // empty receipt list on a route that reports per account is the same thing:
      // the gateway found no eligible account, so nothing landed either.
      const grantsReceipts = typeof opts.receiptOf === 'function'
      const nothingGranted = grantsReceipts
        ? (receipts.length === 0 || !receipts.some(opts.receiptCounts || (() => true)))
        : false
      const emptyBenefit = grantsReceipts && receipts.length === 0
      setNotice({
        tone: nothingGranted ? 'warn' : 'ok',
        text: emptyBenefit
          ? `${label}：网关没有返回可参与该福利的账号`
          : (lines.length > 0 ? `${label}：${lines.join(' · ')}` : `${label}已完成`),
      })
    } catch (error) {
      const message = errText(error)
      setNotice({ tone: 'bad', text: `${label}失败：${message}` })
      setRunLog(prev => [...prev, `[${label}] ${message}`].slice(-400))
    } finally {
      setBusy('')
    }
  }

  /** Persist the "prefer Flash, fall back to free models" switch. */
  async function setPreferFlash(next) {
    setBusy('prefer-flash')
    setNotice(null)
    try {
      const outcome = await gwAction('/settings/save', { daily_chat_prefer_flash: next === true })
      setNotice(actionNotice('切换免费模型策略', outcome))
      await settings.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `切换失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  function accountPicker() {
    return h('select', {
      className: 'wbx-select',
      value: taskAccount,
      title: '选择要执行任务的账号范围',
      onChange: event => setTaskAccount(event.target.value),
    },
      h('option', { value: 'all' }, '全部国内账号（批量）'),
      taskAccounts.map(row => {
        const item = obj(row)
        const uid = str(item.uid)
        return h('option', { key: uid, value: uid }, str(item.nickname) || uid.slice(0, 8))
      }))
  }

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    tasks.error ? h(Notice, { tone: 'bad' }, tasks.error) : null,

    // ================= 每日任务 · 国际版每日签到 =================
    h(Card, {
      title: '每日任务',
      sub: '国际版每日签到与国内版每日福利；按天刷新，可单项执行，也可一键跑完。',
      side: h('div', { className: 'wbx-row' },
        accountPicker(),
        h(Btn, {
          variant: 'primary',
          mini: true,
          busy: busy === '一键执行每日任务',
          onClick: () => act('一键执行每日任务', '/tasks/run', { ...accountScope, claim: autoClaim }, reloadAll, {
            // `/tasks/run` refreshes each account's balance itself, but only for the
            // accounts it picked — re-read those, so the panel shows the same numbers
            // the gateway just read rather than the ones from before the run.
            settle: payload => touchedUids(payload, taskAccount === 'all' ? [] : [taskAccount]),
          }),
        }, '一键执行每日任务')),
    },
      // ---- 国际版每日签到 ----
      h('div', { className: 'wbx-auto-sub' },
        h('div', { className: 'wbx-auto-sub-head' },
          h('div', { className: 'wbx-auto-sub-text' },
            h('h3', { className: 'wbx-auto-sub-title' }, '国际版每日签到'),
            h('p', { className: 'wbx-auto-sub-sub' },
              '每日轻量会话与网页通道打卡，触发官方发放每日活跃 Bonus Pack（+30/+50 积分）')),
          h('div', { className: 'wbx-row' },
            h(Btn, {
              variant: 'primary',
              busy: busy === '一键国际版签到',
              disabled: intlAccounts.length === 0,
              title: intlAccounts.length === 0 ? '没有可参与的国际版账号' : '对全部国际版账号执行每日活跃打卡',
              onClick: () => act('一键国际版签到', '/accounts/daily-chat',
                { uids: intlAccounts.map(row => str(obj(row).uid)) }, reloadAll, {
                  settle: payload => touchedUids(payload, intlAccounts.map(row => str(obj(row).uid))),
                  receiptOf: dailyChatReceiptText,
                }),
            }, '一键国际版签到'),
            h(Btn, {
              variant: 'primary',
              busy: busy === '未活跃打卡',
              disabled: intlPending.length === 0,
              title: intlPending.length === 0 ? '今天所有国际版账号都已打卡' : '只对今天还没打卡的账号执行',
              onClick: () => act('未活跃打卡', '/accounts/daily-chat',
                { uids: intlPending.map(row => str(obj(row).uid)) }, reloadAll, {
                  settle: payload => touchedUids(payload, intlPending.map(row => str(obj(row).uid))),
                  receiptOf: dailyChatReceiptText,
                }),
            }, '未活跃打卡一键打卡'))),

        h('label', { className: 'wbx-auto-check' },
          h('input', {
            type: 'checkbox',
            checked: preferFlash,
            disabled: busy === 'prefer-flash' || !settings.data,
            onChange: event => setPreferFlash(event.target.checked),
          }),
          h('span', { className: 'wbx-auto-check-title' }, '优先 DeepSeek Flash，失败切免费模型'),
          h('em', {
            className: 'wbx-auto-check-state',
            'data-on': preferFlash ? 'true' : 'false',
          }, preferFlash ? '(已启用 · 先 Flash 后免费)' : '(关闭 · 直接使用免费模型)')),

        h('p', { className: 'wbx-auto-sub-note' },
          '开启时先试 deepseek-v4.1-flash（WorkBuddy 调用 ID；后端版本以模型指纹为准），失败后按当前渠道目录顺序切换免费模型；关闭时直接使用免费模型。免费性以当前目录价、实际出站别名和计费结果为准，活动截止与配额另计；手工候选序列不受此开关影响。'),

        h('div', { className: 'wbx-auto-grid-2' },
          h(AutoTile, {
            label: '今日活跃打卡状态',
            tone: intlDone.length >= intlAccounts.length && intlAccounts.length > 0 ? 'ok' : (intlDone.length > 0 ? 'warn' : undefined),
            value: intlAccounts.length > 0
              ? `今日已打卡 (${fmtInt(intlDone.length)}/${fmtInt(intlAccounts.length)})`
              : '没有国际版账号',
            sub: str(dailyChat.next_slot) ? `下一个时段 ${str(dailyChat.next_slot)}` : null,
          }),
          h(AutoTile, {
            label: '累计活跃奖励积分',
            tone: 'warn',
            value: grants.data ? `+${fmtInt(intlWelfare)} 积分` : '—',
            // The grants table is a snapshot, not a live figure: show when it was read.
            sub: str(grants.data && grants.data.fetched_iso) ? `快照于 ${str(grants.data.fetched_iso)}` : null,
          })),

        h('div', { className: 'wbx-auto-slotline' },
          h('span', null,
            '今日时段 ',
            h('b', null, slots.length > 0 ? slots.join(' / ') : '—'),
            dailyChat.random === true ? '（每天随机，间隔 12 小时）' : '',
            str(dailyChat.next_slot) ? h('span', null, ' · 下次 ', h('b', null, str(dailyChat.next_slot))) : null,
            ' · 完成 ',
            h('b', null, `${fmtInt(slotsDone)}/${fmtInt(slotsTotal)}`),
            ' · 单账号预算 ',
            h('b', null, fmtBudget(dailyChat.budget_s))),
          slotsComplete
            ? h('span', { className: 'wbx-auto-done' }, '今天全部完成')
            : null)),
    ),

    // ================= 国内版每日福利 =================
    h(Card, {
      title: '国内版每日福利',
      sub: 'Buddy 加油站签到、猫猫旅行、连登管家与抽奖、夜猫子任务；各项每日额度互不占用。',
      side: h('div', { className: 'wbx-row' },
        h(Btn, {
          variant: 'primary', busy: busy === '一键国内版签到',
          // The sign-in route writes the sign-in but never re-reads the balance, so
          // the panel used to keep showing the pre-sign-in total. Settle the accounts
          // it actually signed in, and report "already signed in" as exactly that.
          onClick: () => act('一键国内版签到', '/accounts/checkin', {}, reloadAll, {
            settle: payload => touchedUids(payload, taskAccounts.map(row => str(obj(row).uid))),
            receiptOf: checkinReceiptText,
            receiptCounts: checkinWasFresh,
          }),
        }, '一键国内版签到'),
        h(Btn, {
          variant: 'primary', busy: busy === '猫猫旅行',
          title: catState.buttonHint,
          disabled: catState.label === '今日已完成',
          onClick: () => act('猫猫旅行', '/tasks/travel', accountScope, reloadAll, {
            // Only a claimed reward moves a balance; the gateway refreshes it there.
            settle: payload => touchedUids(payload, taskAccount === 'all' ? [] : [taskAccount]),
            receiptOf: receipt => {
              const item = obj(receipt)
              const who = str(item.nickname) || shortId(item.uid) || '账号'
              return `${who}: ${str(item.msg) || '已处理'}`
            },
          }),
        }, '猫猫旅行'),
        h(Btn, {
          variant: 'primary', busy: busy === '连登管家与抽奖',
          // Tier exchanges and lottery draws both grant credits, and this route does
          // not refresh the balance — without the settle step they land invisibly.
          onClick: () => act('连登管家与抽奖', '/tasks/streak-bonus', accountScope, reloadAll, {
            settle: taskAccount === 'all' ? taskAccounts.map(row => str(obj(row).uid)) : [taskAccount],
          }),
        }, '连登管家与抽奖'),
        h(Btn, {
          variant: 'primary', busy: busy === '夜猫子任务',
          onClick: () => act('夜猫子任务', '/tasks/night', accountScope, reloadAll, {
            settle: payload => touchedUids(payload, taskAccount === 'all' ? [] : [taskAccount]),
            receiptOf: receipt => {
              const item = obj(receipt)
              return `${str(item.nickname) || shortId(item.uid) || '账号'}: ${arr(item.logs).length > 0 ? str(arr(item.logs)[arr(item.logs).length - 1]) : (item.ok === true ? '完成' : '未完成')}`
            },
          }),
        }, '夜猫子任务')),
    },
      h('div', { className: 'wbx-auto-grid-5' },
        h(AutoTile, {
          label: '本期 Buddy 加油站活动',
          tone: checkinTotal > 0 && checkedIn >= checkinTotal ? 'ok' : (checkedIn > 0 ? 'warn' : undefined),
          value: checkinTotal > 0 ? `今日已领 (${fmtInt(checkedIn)}/${fmtInt(checkinTotal)})` : '—',
        }),
        h(AutoTile, {
          label: '已获取福利总积分',
          tone: 'accent',
          value: grants.data ? `+${fmtInt(cnWelfare)} 积分` : '—',
          sub: checkinCredit > 0
            ? `今日签到 +${fmtInt(checkinCredit)}`
            : (str(grants.data && grants.data.fetched_iso) ? `快照于 ${str(grants.data.fetched_iso)}` : null),
        }),
        h(AutoTile, {
          label: '成长计划连登天数',
          tone: growthStreak !== null && growthStreak > 0 ? 'accent' : undefined,
          // The growth system's own streak: the number the 连登档位 below is redeemed
          // against. It resets with the calendar month, so a small value on the 1st
          // is normal — the title explains that rather than leaving it unexplained.
          value: growthStreak === null ? '—' : `${fmtInt(growthStreak)} 天`,
          sub: growthStreakSub,
          title: growthStreakTitle,
        }),
        h(AutoTile, {
          label: '加油站签到连签',
          tone: checkinMax === null ? undefined : 'accent',
          value: checkinStreakValue,
          sub: checkinStreakSub,
          // The full per-account list is one hover away: "最长 53 天" alone would
          // hide the account that is about to lose its streak.
          title: checkinStreakTitle,
        }),
        h(AutoTile, {
          label: '补签卡余额',
          value: summary.makeup_cards !== undefined ? `${fmtInt(summary.makeup_cards)} 张` : '—',
        }),
        h(AutoTile, {
          label: '成长抽奖次数',
          tone: num(summary.lottery_chances) > 0 ? 'warn' : undefined,
          value: summary.lottery_chances !== undefined ? `${fmtInt(summary.lottery_chances)} 次` : '—',
        })),
      h('div', { className: 'wbx-auto-grid-3' },
        h(AutoTile, {
          label: '猫猫旅行状态',
          tone: catState.tone,
          value: catState.label,
          sub: catState.detail,
        }),
        h(AutoTile, {
          label: '成长能量余额',
          value: summary.energy !== undefined ? fmtInt(summary.energy) : '—',
        }),
        h(AutoTile, {
          label: '连登档位',
          // Statuses come straight from the same growth snapshot as 成长计划连登天数
          // above, so "locked" is a fact about that program rather than a rendering
          // fallback.
          value: arr(summary.tiers).length > 0
            ? arr(summary.tiers).map(row => {
                const item = obj(row)
                return `${str(item.tier)} ${taskStatusLabel(tierStatuses[str(item.tier)])}`
              }).join(' · ')
            : '—',
        })),

      // The gateway keeps balances as a snapshot it only re-reads on request, and the
      // daily-benefit routes above no longer refresh it on their own. Say plainly how
      // old the number on screen is, and offer the same refresh the accounts page has.
      h('div', { className: 'wbx-auto-slotline' },
        h('span', null,
          '积分余额快照于 ',
          h('b', null, creditSnapshotStamp(creditSnapshot(allAccounts)) || '—'),
          ' · 每次签到 / 任务动作都会自动刷新所涉账号'),
        h('span', { className: 'wbx-row-end' }),
        h(Btn, {
          mini: true,
          variant: 'quiet',
          busy: busy === '刷新全部积分',
          title: '向网关为全部账号重新读取一次积分余额',
          onClick: () => {
            const before = creditSnapshot(allAccounts)
            setBusy('刷新全部积分')
            setNotice(null)
            refreshCredits(allAccounts.map(row => str(obj(row).uid)))
              .then(outcome => {
                if (!outcome.ok) {
                  setNotice({ tone: outcome.busy ? 'warn' : 'bad', text: outcome.message })
                  return undefined
                }
                const movement = creditMovement(before, outcome.accounts, allAccounts.map(row => str(obj(row).uid)))
                const label = creditDeltaLabel(movement)
                setNotice({
                  tone: 'ok',
                  text: label ? `积分已刷新：${label}` : '积分已刷新（余额无变化）',
                })
                return Promise.all(reloadAll.map(fn => Promise.resolve().then(fn).catch(() => {})))
              })
              .catch(error => setNotice({ tone: 'bad', text: `刷新积分失败：${errText(error)}` }))
              .finally(() => setBusy(''))
          },
        }, '刷新全部积分')),
    ),

    // ================= 一次性 / 活动福利 =================
    h(Card, {
      title: '一次性 / 活动福利',
      sub: '批量接收、事件上报并领取成长任务、活动任务与小程序任务奖励；不包含任何每日福利。',
      side: h('div', { className: 'wbx-row' },
        accountPicker(),
        h(SwitchLine, { checked: autoClaim, onChange: setAutoClaim }, '自动领取'),
        h(Btn, {
          variant: 'primary',
          busy: busy === '一键完成一次性任务',
          onClick: () => act('一键完成一次性任务', '/tasks/run', { ...accountScope, claim: autoClaim }, reloadAll, {
          settle: payload => touchedUids(payload, taskAccount === 'all' ? [] : [taskAccount]),
        }),
        }, '一键完成一次性任务')),
    },
      h('div', { className: 'wbx-auto-grid-3 wbx-auto-grid-3--tight' },
        h('div', { className: 'wbx-auto-mini' },
          h('span', { className: 'wbx-auto-mini-k' }, '任务完成度'),
          h('span', { className: 'wbx-auto-mini-v' }, `${fmtInt(claimedCount)} / ${fmtInt(taskRows.length)}`)),
        h('div', { className: 'wbx-auto-mini' },
          h('span', { className: 'wbx-auto-mini-k' }, '可领取积分'),
          h('span', { className: 'wbx-auto-mini-v', 'data-tone': 'accent' }, `+${fmtInt(claimableCredit)}`)),
        h('div', { className: 'wbx-auto-mini' },
          h('span', { className: 'wbx-auto-mini-k' }, '需真实完成'),
          h('span', { className: 'wbx-auto-mini-v', 'data-tone': 'warn' }, `${fmtInt(unforgeableCount)} 项`))),

      tasks.loading && taskRows.length === 0 ? h(Skeleton, { rows: 4 }) : null,
      !tasks.loading && taskRows.length === 0
        ? h(Empty, null, str(tasks.data && tasks.data.msg) || '没有可参与的一次性任务')
        : null,

      taskRows.length === 0
        ? null
        : h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table wbx-table--tasks' },
              h('thead', null, h('tr', null,
                h('th', null, '任务名称 / 代码'),
                h('th', null, '任务说明'),
                h('th', { className: 'wbx-num' }, '进度'),
                h('th', { className: 'wbx-num' }, '奖励'),
                h('th', null, '状态'),
                h('th', null, '操作'))),
              h('tbody', null, taskRows.map((row, index) => h(TaskRow, {
                key: str(obj(row).task_code) || String(index),
                task: row,
                busy,
                canClaim: taskAccount !== 'all',
                onClaim: (uid, code) => act('领取', '/tasks/claim', { uid, code }, reloadAll, {
                  // `/tasks/claim` answers with the granted amount but never re-reads
                  // the balance; settle that one account so the credit row moves.
                  settle: [uid],
                }),
              }))))),

      h('div', { className: 'wbx-auto-log-head' },
        h('span', { className: 'wbx-auto-log-title' }, '执行日志'),
        h('span', { className: 'wbx-row-end' }),
        runLog.length > 0
          ? h(Btn, { mini: true, variant: 'quiet', onClick: () => setRunLog([]) }, '清空')
          : null),
      runLog.length === 0
        ? h('div', { className: 'wbx-auto-log wbx-auto-log--empty' },
            '执行「一键完成一次性任务」后，这里显示网关返回的逐条记录。')
        : h('div', { className: 'wbx-auto-log' }, runLog.map((line, index) =>
            h('div', { key: index, className: 'wbx-auto-log-line' }, line))),
    ),

    // ================= 版本与更新 =================
    // One pointer, not a second version card. This page used to read the gateway's
    // own `/updates`, which on an older portable build answers `HTTP 404` for a
    // repository that no longer exists — showing that answer here would contradict
    // the 网关更新 page, which asks GitHub directly and knows better. The 网关更新 tab
    // owns the gateway version state; this card only says where to look.
    h(Card, { title: '版本与更新' },
      h('p', { className: 'wbx-muted' },
        '网关版本、发布说明、检查 / 安装 / 回退与数据备份都在「网关更新」页统一处理。'),
      h('div', { className: 'wbx-row' },
        h(Btn, {
          mini: true,
          variant: 'quiet',
          onClick: () => p.onOpenTab && p.onOpenTab('update'),
        }, '打开「网关更新」页'))),
  )
}
