// Static guard for the 更新 page's two halves.
//
// The failure this prevents is subtle: the 更新 page looks complete while it
// silently lies. Three specific ways that happened while it was being written:
//
//   1. Discovery compared against the *plugin's* version instead of the gateway's,
//      so a gateway one major version behind reported "已是最新".
//   2. The install button queued `/updates/install` without asking the gateway to
//      check first — which the gateway refuses, and on builds whose bundled
//      updater still points at the retired repository it *always* refuses.
//   3. Release notes were rendered without dropping GitHub's generated download
//      block, so the visible "release notes" ended in a wall of asset names.
//
// It also asserts the Host side keeps its promises: the update routes are mounted,
// the gateway is started with the configured repository, and no route that hands a
// file to the browser can reach anything but the two export paths.
//
// Run: node scripts/updates-check.mjs   (exits non-zero on a problem)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8')
const host = read('index.js')
const updatesLib = read('lib', 'updates.js')
const base = read('src', 'client', '01-base.js')
const updatesUi = read('src', 'client', '07a-updates.js')
const shell = read('src', 'client', '08-shell.js')

const problems = []
const check = (ok, message) => { if (!ok) problems.push(message) }

// ---- 1. discovery compares against the gateway, read at check time ----------
check(/getCurrentVersion: \(\) => gatewayVersion/.test(host),
  'index.js: the checker must compare against the gateway version, read at check time (not the plugin version)')
check(/const server = String\(result\.headers\?\.server \?\? ''\)/.test(host),
  "index.js: the gateway build must be read from the /health `Server` header — /health's body carries no version")
check(/version: match \? match\[1\] : ''/.test(host),
  'index.js: /health must parse `wb-proxy/X.Y.Z` out of the Server header')
check(/await probeHealth\(\)/.test(host),
  'index.js: the /update and /update/check routes must refresh the gateway build before answering')
// A comparison against an unknown build must never claim "up to date".
check(/unknownCurrent: !version/.test(updatesLib),
  'lib/updates.js: status() must flag an unknown current version instead of reporting "up to date"')
check(/ensure|unknownCurrent/.test(updatesUi) || /unknownCurrent === true/.test(updatesUi),
  '07a-updates.js: the page must say so when the gateway version is unknown')

// ---- 2. install asks the gateway to check first -----------------------------
{
  const at = updatesUi.indexOf('async function installLatest(')
  check(at >= 0, '07a-updates.js: installLatest() is missing')
  if (at >= 0) {
    const body = updatesUi.slice(at, at + 2400)
    const checkAt = body.indexOf("gwAction('/updates/check'")
    const installAt = body.indexOf("gwAction('/updates/install'")
    check(checkAt >= 0, '07a-updates.js: installLatest() must ask the gateway to check first (it refuses otherwise)')
    check(installAt >= 0, '07a-updates.js: installLatest() must queue /updates/install')
    if (checkAt >= 0 && installAt >= 0) {
      check(checkAt < installAt, '07a-updates.js: the gateway check must happen before the install is queued')
    }
    // The gateway requires its own check to have succeeded; reporting its refusal
    // as success would leave the user waiting for an install that never runs.
    check(/update_available !== true/.test(body),
      '07a-updates.js: installLatest() must stop when the gateway says nothing is available')
    check(/WB_UPDATE_REPO/.test(body),
      '07a-updates.js: the HTTP 404 message must point at WB_UPDATE_REPO, which is the actual cause')
  }
  // A two-step confirm: installing stops the gateway.
  check(/confirmInstall/.test(updatesUi),
    '07a-updates.js: installing must require a second click (it stops and restarts the gateway)')
  check(/async function rollbackTo\(/.test(updatesUi) && /gwAction\('\/updates\/rollback'/.test(updatesUi),
    '07a-updates.js: rollback must go through the gateway (/updates/rollback)')
}

// ---- 3. notes are trimmed, and only an https link is clickable --------------
check(/release-download-block/.test(updatesLib),
  "lib/updates.js: safeNotes() must drop GitHub's generated download block")
check(/function safeReleaseUrl\(/.test(updatesLib) && /startsWith\('https:\/\/'\)/.test(updatesLib),
  'lib/updates.js: only an https release page may reach the UI as a clickable link')
check(/html_url \?\? raw\.releaseUrl \?\? raw\.url/.test(updatesLib),
  'lib/updates.js: the release link must prefer html_url — `url` on the API document is the api.github.com resource')
check(/h\('pre', \{ className: 'wbx-update-notes' \}, notes\)/.test(updatesUi),
  '07a-updates.js: release notes must render as plain text, never parsed as markup')

// ---- 4. the Host mounts the three update routes -----------------------------
for (const [name, pattern] of [
  ['/update', /update: `\$\{API_PREFIX\}\/update`/],
  ['/update/check', /updateCheck: `\$\{API_PREFIX\}\/update\/check`/],
  ['/update/preferences', /updatePreferences: `\$\{API_PREFIX\}\/update\/preferences`/],
]) {
  check(pattern.test(host), `index.js: route ${name} is not declared in ROUTES`)
  const handler = name === '/update' ? 'ROUTES.update,' : (name === '/update/check' ? 'ROUTES.updateCheck,' : 'ROUTES.updatePreferences,')
  check(host.includes(`route(${handler}`), `index.js: route ${name} is declared but never mounted`)
}

// ---- 5. the gateway is started with the configured repository --------------
// The env is assembled into `launched` (a plain object) and passed as `extraEnv`,
// because `WB_INTL_MODEL_ALIAS` rides along with it. Assert the assignment, not
// the old inline object literal.
check(/launched\.WB_UPDATE_REPO = current\.updateRepo/.test(host),
  'index.js: starting the gateway must pass WB_UPDATE_REPO — it is the only way to fix a bundled updater that still points at the retired repository')
check(/processes\.start\(current, \{ port: portOf\(current\.baseUrl\), extraEnv \}\)/.test(host),
  'index.js: the assembled env must actually reach processes.start as extraEnv')
check(/updateRepoApplied/.test(host) && /updateRepoApplied/.test(updatesUi),
  'index.js / 07a-updates.js: a repository change only reaches a running gateway at start, so the mismatch must be visible')
check(/installable: false/.test(updatesUi),
  '07a-updates.js: the install button must be disabled while the update chain is not usable')

// ---- 6. background checks stay opt-in --------------------------------------
{
  const at = updatesLib.indexOf('async check({ manual = false, startup = false } = {})')
  check(at >= 0, 'lib/updates.js: check() signature changed')
  if (at >= 0) {
    const body = updatesLib.slice(at, at + 900)
    check(/if \(!preferences\.background\)/.test(body),
      'lib/updates.js: a non-manual check must do nothing while background checks are off')
    check(/if \(!manual\)/.test(body),
      'lib/updates.js: manual checks must be the only path that bypasses the windows')
  }
  check(/STARTUP_BUDGET = 6/.test(updatesLib),
    'lib/updates.js: the startup budget must stay bounded (a restart loop must not burn the API quota)')
  // "None" means the user turned checking off; it must not be re-enabled silently.
  check(/raw\.source === undefined \|\| raw\.source === null/.test(updatesLib),
    'lib/updates.js: an explicit { type: "none" } must be honoured, not replaced with the default repository')
}

// ---- 7. the file passthrough is a positive list ----------------------------
{
  const at = host.indexOf('const DOWNLOADABLE_PANEL_PATHS')
  check(at >= 0, 'index.js: DOWNLOADABLE_PANEL_PATHS is missing')
  if (at >= 0) {
    const body = host.slice(at, host.indexOf(']', at) + 1)
    for (const allowed of ["'/settings/data-backup/export'", "'/logs/export'"]) {
      check(body.includes(allowed), `index.js: ${allowed} must be downloadable`)
    }
    // Nothing else — in particular no data-plane path and no management write.
    check(!/\/v1\//.test(body), 'index.js: the download allow-list must not admit any /v1/ path')
    check(!/\/accounts/.test(body), 'index.js: the download allow-list must not admit account routes')
  }
  check(/if \(!DOWNLOADABLE_PANEL_PATHS\.has\(pathname\)\)/.test(host),
    'index.js: the download route must check its allow-list before fetching')
  check(/client\.openFile\(target\)/.test(host),
    'index.js: the download route must stream the file, not decode it as JSON')
}

// ---- 8. every new gateway feature degrades on an older build ---------------
// The routes below do not exist before v2.2.x/v2.3.x. Each must be requested in a
// way that renders nothing (or a note) when the gateway answers 404, instead of a
// permanent red banner on a perfectly healthy older gateway.
for (const [route, file, label] of [
  ['/usage/perf', read('src', 'client', '06-usage.js'), '用量'],
  ['/usage/model-credit-trend', read('src', 'client', '06-usage.js'), '用量'],
  ['/settings/data-backup', updatesUi, '更新'],
]) {
  const at = file.indexOf(`'${route}'`)
  check(at >= 0, `${label}: ${route} is not requested at all`)
  if (at < 0) continue
  // The surrounding loader must tolerate a refused answer instead of throwing.
  const window = file.slice(Math.max(0, at - 400), at + 400)
  const tolerant = /if \(!result\.ok\) return null|ok: result\.ok|return result\.ok \?/.test(window)
  check(tolerant, `${label}: ${route} must tolerate a 404 from an older gateway (return no card, not an error)`)
}

// ---- 9. the new page is reachable -----------------------------------------
check(/id: 'update', label: '网关更新'/.test(shell), "08-shell.js: the 网关更新 tab is not registered")
check(/id: 'update', label: 'CodeArts 更新'/.test(shell), "08-shell.js: the CodeArts 更新 tab is not registered")
check(/body = h\(UpdatesModule/.test(shell), '08-shell.js: the 更新 tab renders no module')
check(/item\.id !== 'update'/.test(shell),
  '08-shell.js: 更新 must stay reachable while the gateway is offline — that is when the question matters most')
// The CodeArts provider is independent of the WorkBuddy gateway session.
check(shell.includes('h(CodeArtsModule,') && shell.indexOf('h(CodeArtsModule,') < shell.indexOf('else if (!ready)'),
  '08-shell.js: CodeArts must be reachable without a WorkBuddy session')
// Plugin self-update is ONE shell-owned global view, never a card inside a
// channel update page (those only cover the WorkBuddy gateway / CodeArts runtime).
check(shell.includes('h(PluginUpdateCenter,'), '08-shell.js: the global plugin update center is not rendered')
check(!shell.includes('h(PluginSelfUpdateCard'), '08-shell.js: the plugin card must not be embedded in channel tabs')
check(/pluginView \? null : h\('div', \{ key: source, className: 'wbx-tabs'/.test(shell),
  '08-shell.js: channel tabs must be hidden while the global plugin update view is open')
for (const name of ['07a-updates.js', '07e-codearts.js']) {
  check(!read('src', 'client', name).includes('PluginSelfUpdateCard'), `${name}: channel update page must not embed plugin self-update`)
}

// ---- 10. the module list the render check drives stays complete ------------
{
  const renderCheck = read('scripts', 'render-check.mjs')
  check(renderCheck.includes("'UpdatesModule'"), 'render-check.mjs: UpdatesModule is not rendered')
  check(renderCheck.includes("'PluginUpdateCenter'"), 'render-check.mjs: PluginUpdateCenter is not rendered')
  check(read('scripts', 'check.mjs').includes('unified-panel.mjs'), 'check.mjs: missing service navigation checks')
}

// ---- 11. one authoritative answer about version state ----------------------
// 自动化 used to show its own 版本与更新 card reading the gateway's `/updates`. On an
// older portable build that answers HTTP 404 (retired repository), so the two pages
// could state opposite things. Version state now lives only on 更新.
{
  const automation = read('src', 'client', '06-automation.js')
  check(!/gwData\('\/updates'\)/.test(automation),
    '06-automation.js: 自动化 must not read /updates — the 更新 page owns version state')
  check(/onOpenTab\('update'\)/.test(automation),
    '06-automation.js: the 版本与更新 card must point at the 更新 page instead of duplicating it')
  check(/onOpenTab: id => setTab\(id\)/.test(shell),
    '08-shell.js: shared props must expose onOpenTab so modules can jump tabs')
  // Exactly one module may call the gateway's own update routes for display; the
  // install path is separate and asserted above.
  for (const [name, text] of [
    ['04-overview.js', read('src', 'client', '04-overview.js')],
    ['05-accounts.js', read('src', 'client', '05-accounts.js')],
    ['06-usage.js', read('src', 'client', '06-usage.js')],
  ]) {
    check(!/gwData\('\/updates'\)/.test(text), `${name}: must not show a second version answer`)
  }
}

// ---- 12. the settings page offers the repository, and explains the restart ---
{
  const settings = read('src', 'client', '07-settings-logs.js')
  check(/label: '更新仓库/.test(settings), '07-settings-logs.js: 设置 must offer the update repository')
  check(/updateRepo: str\(config\.updateRepo\)/.test(settings),
    '07-settings-logs.js: the repository must be seeded into the editable draft (otherwise saving wipes it)')
  check(/updateRepoApplied/.test(settings),
    '07-settings-logs.js: the page must say when a running gateway still holds the previous repository')
}

// ---- 13. 添加账号 drives the whole login flow, not just start -------------
//
// The 添加 button used to call only `/accounts/login/start` and show its JSON as a
// notice: no link to open, no polling, so clicking it did nothing a user could
// act on. The three calls below are the flow, and all three must be present.
{
  const accounts = read('src', 'client', '05-accounts.js')
  check(/function AddAccountDialog\(/.test(accounts),
    '05-accounts.js: AddAccountDialog is missing — 添加账号 is a flow, not a one-shot form')
  check(/\/accounts\/login\/start/.test(accounts), '05-accounts.js: the dialog must start a login')
  check(/\/accounts\/login\/poll/.test(accounts), '05-accounts.js: the dialog must poll for completion')
  check(/\/accounts\/login\/cancel/.test(accounts), '05-accounts.js: the dialog must be able to cancel a login')
  // The auth URL has to be a real, clickable link: window.open is blocked in many
  // contexts, so the URL is the mechanism and the tab is only a convenience.
  check(/started\.authUrl\)/.test(accounts) && /href: authUrl/.test(accounts),
    '05-accounts.js: the auth URL must render as a link, not only be opened in a tab')
  check(/ADD_ACCOUNT_TIMEOUT_MS/.test(accounts) && /ADD_ACCOUNT_POLL_MS/.test(accounts),
    '05-accounts.js: the poll must be bounded and timed, never an infinite loop')
  // The old broken call must not come back.
  check(!/busy === '添加', onClick: \(\) => act\('添加', '\/accounts\/login\/start'/.test(accounts),
    "05-accounts.js: 添加 must open the dialog, not fire /accounts/login/start and drop the result")
  check(/kind: 'add'/.test(accounts) && /editing\.kind === 'add'/.test(accounts),
    '05-accounts.js: the add dialog must be wired into the modal switch')
}

if (problems.length === 0) {
  console.log('UPDATES OK — discovery compares against the gateway, install checks first, and every new route degrades on an older build')
  process.exit(0)
}
console.log(`UPDATES CHECK FAILED — ${problems.length} problem(s):`)
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)
