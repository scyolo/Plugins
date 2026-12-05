#!/usr/bin/env node
// dsh-codearts-hub CLI: inspect sign-in state and credential lifetime, renew by hand, discover
// upstream models, read the local ledger, and diagnose wiring without opening the GUI.
//
//   dsh plugin --profile <profile> exec dsh-codearts-hub status [--json]
//   dsh plugin --profile <profile> exec dsh-codearts-hub models [--json]
//   dsh plugin --profile <profile> exec dsh-codearts-hub usage [--json]
//   dsh plugin --profile <profile> exec dsh-codearts-hub identity [--json] [--fix]
//   dsh plugin --profile <profile> exec dsh-codearts-hub renew [--json] [--force]
//   dsh plugin --profile <profile> exec dsh-codearts-hub recover [--json] [--dry-run] [--force]
//   dsh plugin --profile <profile> exec dsh-codearts-hub doctor [--json]
//   dsh plugin --profile <profile> exec dsh-codearts-hub logout
//   dsh plugin --profile <profile> exec dsh-codearts-hub checkin [--json]
import fs from 'node:fs'
import {
  accountLifecycle,
  accountsPath,
  accountList,
  ensureMigrated,
  isCredentialRollback,
  isExpired,
  loadAccounts,
  loadUsage,
  mergeDuplicateAccounts,
  normalizeAccount,
  preserveAccountMeta,
  removeAccount,
  saveAccounts,
  usagePath,
  usageView,
  runtimePath,
} from '../lib/store.js'
import { needsRenewal, renewPass, skipReason } from '../lib/renew.js'
import { discoverModels, claimDailyWelfare, fetchCredits, fetchThinkingVariants, SEED_MODELS } from '../lib/upstream.js'
import { acquireKeeperLock, keeperLogPath, keeperStats, keeperSupportsRequests, releaseKeeperLock, requestKeeperRenewal, spawnKeeper, stopKeeper } from '../lib/keeper.js'
import { readJson, dshHome, shorten } from '../lib/util.js'

const args = process.argv.slice(2)
const command = args.find(arg => !arg.startsWith('-')) ?? 'status'
const asJson = args.includes('--json')
const forced = args.includes('--force')
const dryRun = args.includes('--dry-run')

const PLUGIN_VERSION = (() => {
  try {
    return String(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '0.0.0')
  } catch {
    return '0.0.0'
  }
})()

function out(value) {
  process.stdout.write(`${value}\n`)
}

function fail(message, code = 1) {
  if (asJson) out(JSON.stringify({ ok: false, error: message }, null, 2))
  else process.stderr.write(`${message}\n`)
  process.exit(code)
}

function labelOf(account) {
  return account.label || account.userName || String(account.key ?? '').slice(0, 8)
}

function stamp(value) {
  const at = Date.parse(String(value ?? ''))
  return Number.isFinite(at) ? new Date(at).toLocaleString('zh-CN') : '—'
}

/** The three deadlines, in one line each, so the CLI never hides the lifetime model. */
function lifetimeLines(lifecycle) {
  const credential = lifecycle.credential.expired
    ? `已过期（${stamp(lifecycle.credential.expiresAt)}）`
    : `有效至 ${stamp(lifecycle.credential.expiresAt)}`
  const chain = lifecycle.refreshChain.daysLeft === null
    ? '续期链未知'
    : `续期链约 ${lifecycle.refreshChain.daysLeft} 天后需重新登录（估算，至 ${stamp(lifecycle.refreshChain.expiresAt)}）`
  const term = lifecycle.term.endsAt
    ? `权益至 ${stamp(lifecycle.term.endsAt)}${lifecycle.term.daysLeft !== null ? `（${lifecycle.term.daysLeft} 天）` : ''}${lifecycle.term.expired ? ' · 已到期' : ''}`
    : '权益期限未知'
  return { credential, chain, term }
}

function accountView(account) {
  const lifecycle = accountLifecycle(account)
  return {
    key: account.key,
    label: labelOf(account),
    userName: account.userName,
    userId: account.userId,
    domainId: account.domainId,
    enabled: account.enabled !== false,
    tasksEnabled: account.tasksEnabled !== false,
    autoRenew: account.autoRenew !== false,
    group: account.group || '',
    weight: Number(account.weight) || 1,
    expiration: account.expiration,
    expired: isExpired(account),
    hasRefreshToken: Boolean(account.refreshToken),
    lifecycle,
  }
}

function keeperInfo() {
  const keeper = keeperStats()
  const pass = keeper.state?.lastPass ?? null
  return {
    alive: keeper.alive,
    reason: keeper.reason,
    pid: keeper.state?.pid ?? null,
    version: keeper.state?.version ?? null,
    heartbeatAt: Number(keeper.state?.heartbeatAt) ? new Date(Number(keeper.state.heartbeatAt)).toISOString() : null,
    lastPassAt: Number(pass?.at) ? new Date(Number(pass.at)).toISOString() : null,
    lastPassRenewed: Number(pass?.renewed) || 0,
    lastPassSkipped: Number(pass?.skipped) || 0,
    needsLogin: Array.isArray(pass?.needsLogin) ? pass.needsLogin : [],
    retrying: Array.isArray(pass?.retrying) ? pass.retrying : [],
    log: keeperLogPath(),
  }
}

async function cmdStatus() {
  ensureMigrated()
  const state = loadAccounts()
  const accounts = accountList(state).map(accountView)
  const runtime = readJson(runtimePath(), null)
  const keeper = keeperInfo()
  const summary = {
    accounts: accounts.length,
    needsLogin: accounts.filter(item => item.lifecycle.state === 'needs-login').length,
    expiredRenewable: accounts.filter(item => item.lifecycle.state === 'expired-renewable').length,
    renewFailing: accounts.filter(item => item.lifecycle.state === 'renew-failing').length,
    termExpired: accounts.filter(item => item.lifecycle.state === 'term-expired').length,
    active: accounts.filter(item => item.lifecycle.state === 'active').length,
  }
  const payload = {
    ok: accounts.length > 0,
    provider: 'codeart',
    plugin: { id: 'dsh-codearts-hub', version: PLUGIN_VERSION },
    summary,
    accounts,
    keeper,
    runtime: runtime ? { activatedAt: runtime.activatedAt, node: runtime.node, provider: runtime.provider } : null,
    files: { accounts: accountsPath(), usage: usagePath(), runtime: runtimePath() },
  }
  if (asJson) return out(JSON.stringify(payload, null, 2))
  if (accounts.length === 0) out('尚未登录。在左侧栏「CodeArts 中枢 → 账号」里点击「使用华为云账号登录」。')
  else {
    out(`已保存 ${accounts.length} 个账号（有效 ${summary.active} · 需要重新登录 ${summary.needsLogin} · 凭证可续期 ${summary.expiredRenewable} · 权益到期 ${summary.termExpired}）：`)
    for (const account of accounts) {
      const lines = lifetimeLines(account.lifecycle)
      out(`  - ${account.label} [${account.lifecycle.stateLabel}]${account.autoRenew ? '' : ' · 自动续期已关闭'}`)
      out(`      凭证：${lines.credential}`)
      out(`      ${lines.chain}`)
      out(`      ${lines.term}`)
      if (account.lifecycle.renew.lastError) out(`      最近一次续期失败：${account.lifecycle.renew.lastError}`)
    }
  }
  out(keeper.alive
    ? `凭证保活：运行中（pid ${keeper.pid}，本轮续期 ${keeper.lastPassRenewed} 个，最近一轮 ${stamp(keeper.lastPassAt)}）`
    : `凭证保活：未运行（${keeper.reason}）—— 在「自动化」页可以开启`)
  if (runtime?.activatedAt) out(`插件已在本进程激活：${runtime.activatedAt}`)
  process.exit(accounts.length > 0 ? 0 : 1)
}

async function cmdModels() {
  const state = loadAccounts()
  const accounts = accountList(state)
  if (accounts.length === 0) fail('尚未登录，无法发现模型。先运行 status 看看。')
  let best = accounts.find(account => !isExpired(account)) ?? accounts[0]
  if (needsRenewal(best, { respectAutoRenew: false })) {
    const keeper = keeperStats()
    if (keeper.alive) {
      if (!asJson) out('（凭证正在由保活进程续期，本次直接使用磁盘上的最新凭证）')
      const live = loadAccounts()
      best = live.accounts[best.key] ?? best
    } else {
      const outcome = await renewPass([best], { by: 'manual' })
      const updated = outcome.updated[0]
      if (updated) {
        const live = loadAccounts()
        live.accounts[best.key] = updated
        saveAccounts(live)
        best = updated
        if (!asJson && outcome.renewed > 0) out('（凭证已自动续期）')
      } else if (isExpired(best)) {
        fail(`凭证已过期且续期失败：${outcome.results[0]?.reason ?? '未知原因'}；请在「账号」页点「重新登录」`)
      }
    }
  }
  const result = await discoverModels(best)
  const models = result.models.length > 0
    ? result.models
    : SEED_MODELS.map(model => ({ ...model, sources: ['seed'] }))
  // Thinking strengths decide whether the composer offers 推理强度 at all, so the one command whose
  // job is "why is / isn't this model in the selector" has to report them too.
  let variants = new Map()
  let variantError = ''
  if (models.length > 0) {
    try {
      variants = await fetchThinkingVariants(best, models.map(model => model.id))
    } catch (error) {
      variantError = String(error?.message ?? error)
    }
  }
  const strengthsOf = model => {
    const variant = variants.get(String(model.id).toLowerCase())
    if (!variant) return { strengths: [], defaultStrength: '' }
    return { strengths: variant.strengths, defaultStrength: variant.defaultStrength }
  }
  const payload = {
    ok: models.length > 0,
    account: labelOf(best),
    usedFallback: result.models.length === 0,
    errors: result.errors,
    variantError,
    models: models.map(model => ({
      id: model.id,
      name: model.name,
      contextWindow: model.contextWindow,
      maxTokens: model.maxTokens,
      supportsImages: model.supportsImages === true,
      benefit: model.benefit === true,
      sources: model.sources ?? [],
      ...strengthsOf(model),
    })),
  }
  if (asJson) return out(JSON.stringify(payload, null, 2))
  out(`账号 ${payload.account} 发现 ${models.length} 个模型${payload.usedFallback ? '（内置种子清单）' : ''}`)
  for (const error of result.errors) out(`  warning: ${error.name} 失败：${shorten(error.message, 160)}`)
  if (variantError) out(`  warning: 思考档位查询失败：${shorten(variantError, 160)}（模型菜单将不显示推理强度）`)
  for (const model of payload.models) {
    const tags = [
      model.supportsImages ? '图像' : null,
      model.benefit ? '限时福利' : null,
      `输出 ${model.maxTokens}`,
      `上下文 ${model.contextWindow}`,
      model.strengths.length > 0 ? `思考档位 ${model.strengths.join('/')}` : '无思考档位',
    ].filter(Boolean).join(' · ')
    out(`  - ${model.id}  ${model.name}  (${tags})`)
  }
}

/**
 * Renew by hand.
 *
 * The keeper is the single writer while it holds the lock, so a manual renewal is a *request* to
 * it rather than a second renewal: the CLI drops the handoff note, the keeper wakes, and the CLI
 * reports whatever rotation lands on disk. Nothing is refused merely because 保活 is on — that
 * refusal is what used to turn a simple「续期」into an error message.
 *
 * --force keeps its old meaning: skip the handoff and renew in this process, which is the escape
 * hatch for a keeper that cannot take requests at all.
 */
async function cmdRenew() {
  const state = loadAccounts()
  const accounts = accountList(state)
  if (accounts.length === 0) fail('尚未登录，无法续期。')
  const keeper = keeperStats()
  // A keeper whose heartbeat has gone stale is not making progress (the same rule the plugin uses),
  // so it cannot take a request either — that is the escape hatch --force documents.
  const keeperResponsive = keeper.alive === true && keeper.stale !== true
  if (keeperResponsive && !forced && keeperSupportsRequests(keeper.state)) {
    const results = []
    for (const account of accounts) {
      // The keeper renews what its own rules allow and nothing else: a credential that is still
      // good, an account with 自动续期 off, or one waiting out a backoff would be skipped by every
      // pass. Asking anyway would burn the timeout and then report a failure for an account that
      // never needed anything, so those are reported as-is instead.
      const due = needsRenewal(account, { respectAutoRenew: false }) || accountLifecycle(account).credential.expired
      if (!due || skipReason(account)) {
        results.push({
          key: account.key,
          label: labelOf(account),
          ok: true,
          state: 'fresh',
          expiration: account.expiration,
          reason: '凭证仍有效，无需续期',
        })
        continue
      }
      const outcome = await requestKeeperRenewal(account, { timeoutMs: 20_000 })
      results.push({
        key: account.key,
        label: labelOf(account),
        ok: outcome.ok === true,
        state: outcome.ok ? 'renewed' : (outcome.reason === 'verdict' ? 'needs-login-or-retry' : 'unchanged'),
        expiration: outcome.ok ? outcome.account?.expiration ?? '' : account.expiration,
        reason: outcome.ok
          ? ''
          : (outcome.settled?.lastRenewError
            || (outcome.reason === 'timeout' ? '保活进程没有在 20 秒内完成续期' : '')),
      })
    }
    const renewed = results.filter(item => item.state === 'renewed').length
    const payload = {
      ok: results.every(item => item.ok),
      by: 'keeper',
      checked: results.length,
      renewed,
      skipped: results.length - renewed,
      results,
    }
    if (asJson) {
      out(JSON.stringify(payload, null, 2))
      if (!payload.ok) process.exit(1)
      return
    }
    out('续期（由保活进程执行）：成功 ' + renewed + ' 个 · 其余 ' + (results.length - renewed) + ' 个')
    for (const item of results) {
      const state = item.state === 'renewed' ? '已续期' : (item.state === 'fresh' ? '凭证仍有效' : item.state)
      out('  - ' + item.label + ': ' + state + (item.reason ? '（' + item.reason + '）' : ''))
    }
    if (!payload.ok) process.exit(1)
    return
  }
  if (keeperResponsive && !forced) {
    const pass = keeper.state?.lastPass ?? null
    const note = '保活进程（pid ' + (keeper.state?.pid ?? '?') + '，版本 ' + (keeper.state?.version ?? '?')
      + '）不支持按需续期：加 --force 会让本命令临时停掉它，自行续期后再拉起来。'
      + '\n本轮续期 ' + (Number(pass?.renewed) || 0) + ' 个，跳过 ' + (Number(pass?.skipped) || 0) + ' 个。'
    if (asJson) return out(JSON.stringify({ ok: false, skipped: 'keeper-active', message: note, keeper: keeperInfo() }, null, 2))
    return fail(note)
  }
  const outcome = await renewPass(accounts, { by: 'manual' })
  if (outcome.updated.length > 0) {
    const live = loadAccounts()
    for (const record of outcome.updated) {
      if (live.accounts[record.key]) live.accounts[record.key] = record
    }
    saveAccounts(live)
  }
  const payload = { ok: outcome.needsLogin.length === 0, ...outcome }
  if (asJson) return out(JSON.stringify(payload, null, 2))
  out(`续期：成功 ${outcome.renewed} 个 · 跳过 ${outcome.skipped} 个 · 共检查 ${outcome.checked} 个`)
  for (const item of outcome.results) {
    if (item.state === 'idle') continue
    out(`  - ${item.label}: ${item.state}${item.reason ? `（${item.reason}）` : ''}`)
  }
  if (outcome.needsLogin.length > 0) {
    out(`需要重新登录：${outcome.needsLogin.join('、')}（账号已保留，登录后自动恢复保活）`)
    process.exit(1)
  }
}

async function cmdCheckin() {
  const accounts = accountList(loadAccounts())
  if (accounts.length === 0) fail('尚未登录，无法签到。')
  const results = []
  for (const account of accounts) {
    const label = labelOf(account)
    const lifecycle = accountLifecycle(account)
    if (lifecycle.state === 'needs-login') {
      results.push({ label, state: 'failed', amount: 0, message: '需要重新登录：请在「账号」页点「重新登录」' })
      continue
    }
    if (lifecycle.credential.expired) {
      const outcome = await renewPass([account], { by: 'manual' })
      const updated = outcome.updated[0]
      if (!updated || isExpired(updated)) {
        results.push({ label, state: 'failed', amount: 0, message: '凭证已过期且续期未成功，请重试或重新登录' })
        continue
      }
      const live = loadAccounts()
      live.accounts[account.key] = updated
      saveAccounts(live)
      results.push({ label, ...(await claimDailyWelfare(updated)) })
      continue
    }
    results.push({ label, ...(await claimDailyWelfare(account)) })
  }
  const claimed = results.filter(item => item.state === 'claimed')
  const payload = { ok: claimed.length > 0 || results.every(item => item.state === 'already'), results, amount: claimed.reduce((sum, item) => sum + (Number(item.amount) || 0), 0) }
  if (asJson) return out(JSON.stringify(payload, null, 2))
  out(`签到：${claimed.length > 0 ? `领到 ${payload.amount} 积分` : '今天都签过了或暂不可领'}`)
  for (const item of results) out(`  - ${item.label}: ${item.state}${item.message ? `（${item.message}）` : ''}`)
}

/** Best-effort credits for the usage listing; never fails the command. */
async function creditsSection(accounts) {
  const rows = []
  for (const account of accounts) {
    if (isExpired(account)) continue
    try {
      const value = await fetchCredits(account)
      rows.push({ label: labelOf(account), ...value })
    } catch (error) {
      rows.push({ label: labelOf(account), error: String(error?.message ?? error) })
    }
  }
  return rows
}

async function cmdUsage() {
  const state = loadUsage()
  const view = usageView(state)
  const runtime = readJson(runtimePath(), null)
  const accounts = accountList(loadAccounts())
  const labels = new Map(accounts.map(account => [account.key, account.label || account.userName || account.key]))
  const slots = Array.isArray(runtime?.slots) ? runtime.slots : []
  const creditRows = await creditsSection(accounts)
  const slotRows = slots.map(slot => ({
    account: labels.get(slot.key) ?? slot.key,
    held: slot.held,
    limit: slot.limit,
    free: slot.free,
    coolingUntil: slot.coolingUntil ?? null,
  }))
  const lifetimes = accounts.map(account => ({ label: labelOf(account), ...accountLifecycle(account) }))
  if (asJson) {
    return out(JSON.stringify({
      ok: true,
      ...view,
      slots: slotRows,
      slotsAt: runtime?.slotsAt ?? null,
      credits: creditRows,
      lifetimes: lifetimes.map(item => ({ label: item.label, state: item.state, stateLabel: item.stateLabel, refreshChainDaysLeft: item.refreshChain.daysLeft, termDaysLeft: item.term.daysLeft })),
    }, null, 2))
  }
  const percent = rate => (rate == null ? '—' : `${(rate * 100).toFixed(1)}%`)
  out(`本机用量（只统计经本插件发出的请求，不等于账号额度；账本保留 ${view.retentionDays} 天）`)
  out(`  今日：${view.today.requests} 次 · 输入 ${view.today.inputTokens} · 输出 ${view.today.outputTokens} · 缓存命中 ${percent(view.today.cacheHitRate)}`)
  out(`  近 30 天：${view.window30.requests} 次 · 输入 ${view.window30.inputTokens} · 输出 ${view.window30.outputTokens} · 缓存命中 ${percent(view.window30.cacheHitRate)}`)
  out(`  累计：${view.total.requests} 次 · 输入 ${view.total.inputTokens} · 输出 ${view.total.outputTokens} · 缓存命中 ${percent(view.total.cacheHitRate)} · 活跃 ${view.total.activeDays} 天`)
  if (view.byModel.length > 0) {
    out('  按模型：')
    for (const row of view.byModel.slice(0, 10)) {
      out(`    - ${row.model}: ${row.requests} 次 · 输入 ${row.inputTokens} · 输出 ${row.outputTokens} · 缓存 ${percent(row.inputTokens > 0 ? row.cachedTokens / row.inputTokens : null)}`)
    }
  }
  if (view.byAccount.length > 0) {
    out('  按账号：')
    for (const row of view.byAccount.slice(0, 10)) out(`    - ${row.account}: ${row.requests} 次 · 输入 ${row.inputTokens} · 输出 ${row.outputTokens}`)
  }
  out('  近 7 天缓存命中率：')
  for (const day of view.daySeries) out(`    ${day.day}  ${percent(day.cacheHitRate)}  (${day.requests} 次请求)`)
  const busiest = [...view.hourly].filter(hour => hour.requests > 0)
  if (busiest.length > 0) out(`  今日最忙时段：${busiest.map(hour => `${hour.hour}:00=${hour.requests}`).join(' ')}`)
  if (slotRows.length > 0) {
    out(`  会话槽位（宿主每 10 秒刷新一次${runtime?.slotsAt ? `，快照 ${runtime.slotsAt}` : ''}）：`)
    for (const row of slotRows) {
      const cooling = row.coolingUntil ? `（冷却至 ${new Date(row.coolingUntil).toLocaleTimeString('zh-CN')}）` : ''
      out(`    - ${row.account}: 占用 ${row.held}/${row.limit}，空闲 ${row.free}${cooling}`)
    }
  } else {
    out('  会话槽位：宿主尚未写入快照（DSH 启动后约 10 秒出现）。')
  }
  for (const row of creditRows) {
    if (row.credits) {
      const total = row.credits.total
      const checkin = row.welfare ? (row.welfare.claimedToday ? '今日已签到' : (row.welfare.claimable ? `今日可签到 +${row.welfare.amount}` : '签到状态未知')) : '签到状态未知'
      out(`  积分（${row.label}）：${total.remain} / ${total.total} · 套餐 ${row.credits.planName || '—'} · ${row.credits.periodEnd || '—'} 到期 · ${checkin}`)
    } else if (row.error) {
      out(`  积分（${row.label}）：读取失败 —— ${shorten(row.error, 120)}`)
    }
  }
  out('  官方额度明细：https://codearts.huaweicloud.com/portal/settings/personal-usage')
}

async function cmdIdentity() {
  const fix = args.includes('--fix')
  let state = loadAccounts()
  let accounts = accountList(state)
  const seen = new Map()
  for (const account of accounts) {
    const id = account.userId || `(no-id:${account.key})`
    if (!seen.has(id)) seen.set(id, [])
    seen.get(id).push(account)
  }
  const duplicates = [...seen.entries()].filter(([, items]) => items.length > 1)
  let merged = 0
  if (fix && duplicates.length > 0) {
    const result = mergeDuplicateAccounts(state)
    merged = result.merged
    if (merged > 0) {
      saveAccounts(state)
      state = loadAccounts()
      accounts = accountList(state)
    }
  }
  const payload = {
    ok: true,
    fixed: fix,
    merged,
    accounts: accounts.map(account => ({
      key: account.key,
      userId: account.userId,
      userName: account.userName,
      domainId: account.domainId,
      storedAt: account.storedAt,
      state: accountLifecycle(account).stateLabel,
      loginCount: Number(account.loginCount) || 0,
      lastLoginAt: account.lastLoginAt ?? null,
    })),
    duplicates: fix ? [] : duplicates.map(([userId, items]) => ({ userId, keys: items.map(item => item.key) })),
  }
  if (asJson) return out(JSON.stringify(payload, null, 2))
  if (accounts.length === 0) out('尚未登录任何账号。')
  for (const account of payload.accounts) {
    out(`  - ${account.userName || account.key}  userId=${account.userId || '（空）'}  domain=${account.domainId || '—'}  [${account.state}]`)
  }
  if (fix) out(`已合并 ${merged} 条重复账号。`)
  else if (duplicates.length > 0) {
    out('发现重复条目（同一个 userId 出现多次），加 --fix 可以合并：')
    for (const duplicate of duplicates) out(`  ! ${duplicate.userId}: ${duplicate.keys.join(', ')}`)
  } else if (accounts.length > 0) out('身份稳定，没有重复条目。')
}

async function cmdDoctor() {
  const accounts = accountList(loadAccounts())
  const checks = []
  let writable = false
  try {
    fs.mkdirSync(dshHome(), { recursive: true })
    fs.accessSync(dshHome(), fs.constants.W_OK)
    writable = true
  } catch { /* not writable */ }
  checks.push({ name: 'DSH 主目录', status: writable ? 'ok' : 'fail', detail: dshHome() })
  checks.push({ name: '账号文件', status: accounts.length > 0 ? 'ok' : 'warn', detail: accounts.length > 0 ? `${accounts.length} 个账号` : '尚未登录' })

  const lifecycles = accounts.map(account => ({ account, lifecycle: accountLifecycle(account) }))
  const needsLogin = lifecycles.filter(item => item.lifecycle.state === 'needs-login')
  const renewable = lifecycles.filter(item => item.lifecycle.state === 'expired-renewable')
  const renewFailing = lifecycles.filter(item => item.lifecycle.state === 'renew-failing')
  const termSoon = lifecycles.filter(item => item.lifecycle.term.daysLeft !== null && item.lifecycle.term.daysLeft >= 0 && item.lifecycle.term.daysLeft <= 7)
  checks.push({
    name: '使用期限',
    status: needsLogin.length === 0 && renewable.length === 0 && renewFailing.length === 0 ? 'ok' : 'warn',
    detail: accounts.length === 0
      ? '尚无账号'
      : [
          `需要重新登录 ${needsLogin.length}`,
          `凭证可续期 ${renewable.length}`,
          `续期失败将重试 ${renewFailing.length}`,
          `权益 7 天内到期 ${termSoon.length}`,
        ].join(' · '),
  })

  const keeper = keeperInfo()
  checks.push({
    name: '凭证保活',
    status: keeper.alive ? 'ok' : (accounts.length === 0 ? 'warn' : 'warn'),
    detail: keeper.alive
      ? `运行中 pid ${keeper.pid} · 本轮续期 ${keeper.lastPassRenewed} 个 · 最近一轮 ${stamp(keeper.lastPassAt)}`
      : `未运行（${keeper.reason}）`,
  })

  checks.push({ name: '用量账本', status: 'ok', detail: usagePath() })
  checks.push({ name: '运行时自检', status: fs.existsSync(runtimePath()) ? 'ok' : 'warn', detail: runtimePath() })
  // The failure the host shows is rebuilt by the harness, so the upstream reason only survives
  // in this file: print it here or there is nothing to investigate.
  let lastFailure = null
  try {
    const runtime = JSON.parse(fs.readFileSync(runtimePath(), 'utf8'))
    lastFailure = (Array.isArray(runtime.failures) ? runtime.failures[0] : null) ?? runtime.lastFailure ?? null
  } catch { /* no runtime file yet */ }
  checks.push({
    name: '最近一次请求失败',
    status: lastFailure ? 'warn' : 'ok',
    detail: lastFailure
      ? `${lastFailure.at} · ${lastFailure.model || '未知模型'} · [${lastFailure.code}]${lastFailure.status ? ' ' + lastFailure.status : ''} ${String(lastFailure.message ?? '').slice(0, 200)}`
      : '还没有失败的请求',
  })
  const payload = {
    ok: checks.every(check => check.status !== 'fail'),
    checks,
    versions: { plugin: PLUGIN_VERSION, node: process.versions.node, platform: process.platform },
  }
  if (asJson) return out(JSON.stringify(payload, null, 2))
  out('环境诊断（不包含任何令牌内容）：')
  for (const check of payload.checks) out(`  [${check.status}] ${check.name}: ${check.detail}`)
  out(`  node ${payload.versions.node} · ${payload.versions.platform} · plugin ${payload.versions.plugin}`)
}

async function cmdLogout() {
  const state = loadAccounts()
  for (const account of accountList(state)) removeAccount(state, account.key)
  saveAccounts(state)
  try { fs.rmSync(runtimePath(), { force: true }) } catch { /* best effort */ }
  if (asJson) out(JSON.stringify({ ok: true, removed: true }, null, 2))
  else out('已清除本插件保存的凭证（不影响华为云账号本身）。')
}

/**
 * Re-test the accounts that are marked 需要重新登录.
 *
 * Why this command exists: version 0.3.0 could mark a *healthy* account as 需要重新登录 when it
 * lost a concurrent renewal — the loser presented an already-spent single-use refresh token and the
 * old code read that as an auth rejection. The marker is sticky (`skipReason()` refuses to renew
 * any account that carries it), so an account healed upstream would still wait for a human click.
 * This clears the marker and lets the normal renewal path have one honest attempt:
 *
 *  * if the rotation on disk is still good, the account comes back with no sign-in at all;
 *  * if the token really was consumed, the marker is set again — the exact state it was in.
 *
 * It cannot make anything worse, which is why it is safe to run on a healthy-looking account.
 *
 * Concurrency: the refresh token is single-use, so this must be the only writer. The keeper holds
 * the lock, so `--force` stops it for the duration and starts a fresh one afterwards; without
 * `--force` the command refuses rather than racing it.
 */
async function cmdRecover() {
  const before = accountList(loadAccounts())
  const poisoned = before.filter(account => account.needsLoginAt && account.refreshToken)
  if (poisoned.length === 0) {
    if (asJson) return out(JSON.stringify({ ok: true, candidates: 0, message: '没有标记为需要重新登录的账号' }, null, 2))
    return out('没有标记为「需要重新登录」的账号，无需恢复。')
  }

  const candidates = poisoned.map(account => account.label || account.userName || String(account.key).slice(0, 8))
  // A dry run touches nothing, so it runs before the keeper gate: seeing what would happen must
  // never require stopping 保活 first.
  if (dryRun) {
    const payload = { ok: true, dryRun: true, candidates }
    if (asJson) return out(JSON.stringify(payload, null, 2))
    return out(`会尝试恢复 ${candidates.length} 个账号：${candidates.join('、')}（--dry-run，未发请求）`)
  }

  if (keeperStats().alive && !forced) {
    const note = `保活进程正在运行（pid ${keeperStats().pid ?? '?'}）：恢复要清掉 needsLoginAt 后重新续期，`
      + '两个写者会抢同一张一次性刷新令牌。\n先关掉保活（「自动化 → 凭证续期保活」），或加 --force 让本命令临时停掉它再拉起来。'
    if (asJson) return out(JSON.stringify({ ok: false, skipped: 'keeper-active', message: note }, null, 2))
    return fail(note)
  }

  // Stop the keeper before taking the lock: `stopKeeper()` clears the lock file, so it has to run
  // first or it would delete the lock this process just acquired.
  const wasAlive = keeperStats().alive
  if (wasAlive) stopKeeper()
  const lock = acquireKeeperLock()
  if (!lock.ok) {
    const note = `无法取得保活锁（${lock.reason}）：有别的进程在续期，稍后再试。`
    if (asJson) return out(JSON.stringify({ ok: false, error: note }, null, 2))
    return fail(note)
  }

  try {
    const backup = `${accountsPath()}.bak-recover-${new Date().toISOString().replace(/[:.]/g, '-')}`
    try { fs.copyFileSync(accountsPath(), backup) } catch { /* the write below reports it */ }

    const cleared = poisoned.map(account => normalizeAccount(preserveAccountMeta(account, {
      ...account,
      needsLoginAt: null,
      nextRenewAt: null,
      renewAttempts: 0,
    })))
    const outcome = await renewPass(cleared, { by: 'manual' })

    const live = loadAccounts()
    let applied = 0
    for (const record of outcome.updated) {
      if (!record?.key || !live.accounts[record.key]) continue
      // Same rule as the keeper: an older record must never undo a newer rotation.
      if (isCredentialRollback(live.accounts[record.key], record)) continue
      live.accounts[record.key] = normalizeAccount(preserveAccountMeta(record, { ...record }))
      applied += 1
    }
    if (applied > 0) saveAccounts(live)

    const after = accountList(loadAccounts())
    const revived = after.filter(account => !account.needsLoginAt)
    const payload = {
      ok: outcome.needsLogin.length === 0,
      backup,
      revived: after.length - after.filter(account => account.needsLoginAt).length,
      stillNeedsLogin: outcome.needsLogin,
      outcome: { renewed: outcome.renewed, adopted: outcome.adopted ?? 0, checked: outcome.checked },
      accounts: after.map(account => accountView(account)),
    }
    if (asJson) return out(JSON.stringify(payload, null, 2))
    out(`恢复：成功 ${outcome.renewed} 个 · 采纳并发续期 ${outcome.adopted ?? 0} 个 · 仍需登录 ${outcome.needsLogin.length} 个`)
    for (const account of after) {
      out(`  ${account.needsLoginAt ? '✗' : '✓'} ${labelOf(account)}  凭证至 ${stamp(account.expiration)}`)
    }
    out(`备份：${backup}`)
    if (outcome.needsLogin.length > 0) {
      out(`仍需要一次手动登录：${outcome.needsLogin.join('、')}（它们的刷新令牌确实已被上游消费，登录后不会再复发）`)
      process.exitCode = 1
    } else {
      out('全部账号已恢复，不需要重新登录。')
    }
  } finally {
    releaseKeeperLock()
    if (wasAlive) {
      const restarted = spawnKeeper({ pluginVersion: PLUGIN_VERSION })
      out(`保活进程已重新拉起：${restarted.ok ? `pid ${restarted.pid ?? '?'}` : restarted.reason}`)
    }
  }
}

const commands = {
  status: cmdStatus,
  models: cmdModels,
  usage: cmdUsage,
  identity: cmdIdentity,
  renew: cmdRenew,
  recover: cmdRecover,
  doctor: cmdDoctor,
  logout: cmdLogout,
  checkin: cmdCheckin,
}

const run = commands[command]
if (!run) {
  fail(`未知子命令 ${command}；可用：${Object.keys(commands).join(' / ')}`, 2)
}
Promise.resolve()
  .then(run)
  .catch(error => fail(String(error?.message ?? error)))
