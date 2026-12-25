// One command for the whole browser-bundle gate:
//   node scripts/check.mjs        (lint → build → syntax → render all modules)
// --fast runs with an empty profile and an isolated gateway fixture.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const fast = process.argv.includes('--fast')
const env = { ...process.env }
if (fast) {
  // Some checks run static assertions before trying a saved panel connection.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wb-check-'))
  env.DSH_HOME = profile
  process.once('exit', () => fs.rmSync(profile, { recursive: true, force: true }))
}

function run(label, args) {
  process.stdout.write(`\n=== ${label}\n`)
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', cwd: path.resolve(here, '..'), env })
  if (result.status !== 0) {
    console.error(`\nFAILED at: ${label}`)
    process.exit(result.status || 1)
  }
}

run('lint sources', [path.join(here, 'lint-client.mjs')])
run('build client.js', [path.join(here, 'build-client.mjs')])
run('syntax check', ['--check', path.resolve(here, '..', 'client.js')])
run('汇流中枢服务切换与离线隔离', [path.resolve(here, '..', 'test', 'unified-panel.mjs')])
run('CodeArts 账号、模型与接管', [path.resolve(here, '..', 'test', 'codearts-standalone.mjs')])
run('本机客户端与 API 账号', [path.resolve(here, '..', 'test', 'clients-standalone.mjs')])
run('GitHub 授权与取消', [path.resolve(here, '..', 'test', 'github-standalone.mjs')])
run('updates contract (版本发现 / 安装 / 降级)', [path.join(here, 'updates-check.mjs')])
run('update adopt table (CodeArts 跳过)', [path.join(here, 'update-adopt-check.mjs')])
run('account activity column (成长计划 / 加油站 按版本)', [path.join(here, 'account-activity-check.mjs')])
run('api keys (增删改 / 版本绑定 / 账号入口)', [path.join(here, 'api-keys-check.mjs')])
run('dispatch diagnosis (白名单缺口 / 配额 / 优先级)', [path.join(here, 'dispatch-check.mjs')])
run('gateway adoption (pool_busy / 保留积分 / 媒体模型)', [path.join(here, 'gateway-adoption-check.mjs')])
run('release discovery unit tests', [path.resolve(here, '..', 'test', 'updates.mjs')])
run('plugin self-update unit tests', [path.resolve(here, '..', 'test', 'self-update.mjs')])
run('plugin self-update UI interactions', [path.resolve(here, '..', 'test', 'self-update-ui.mjs')])
run('plugin release & self-update end-to-end pipeline', [path.resolve(here, '..', 'test', 'release-pipeline.mjs')])
run('model multiplier tests (解析 / 差分 / 巡检)', [path.resolve(here, '..', 'test', 'models.mjs')])
run('upstream pricing tests (真实报价 / 活动 / 免费优先)', [path.resolve(here, '..', 'test', 'upstream-pricing.mjs')])
run('gateway timeout policy (读 / 账号池动作 / 目录)', [path.resolve(here, '..', 'test', 'timeouts.mjs')])
run('host routes (HTTP /update /download /call)', [
  path.resolve(here, '..', 'test', 'host-routes.mjs'),
  ...(fast ? [] : ['--live']),
])
run('realm sharing (总览 → 网关)', [path.join(here, 'realm-sharing-check.mjs')])
run('streak (连续登录天数取账号快照)', [path.join(here, 'streak-check.mjs')])
run('credit settle (签到后积分刷新)', [path.join(here, 'credit-settle-check.mjs')])
run('default page size (10 rows)', [path.join(here, 'default-limit-check.mjs')])
if (!fast) run('account row layout (two lines)', [path.join(here, 'account-layout-check.mjs')])
else console.log('\nSKIP live DSH/GUI checks (--fast); offline build, units and gateway checks still run')
run('css cascade (white button text)', [path.join(here, 'css-cascade-check.mjs')])
if (!fast) run('auth persistence (免密登录)', [path.join(here, 'auth-persistence-check.mjs')])
if (!fast) run('credit settle live (真机签到 → 积分刷新)', [path.join(here, 'credit-settle-live-check.mjs')])
if (!fast) run('credit UI (快照提示 / 刷新入口)', [path.join(here, 'credit-ui-check.mjs')])
if (!fast) run('render every module (live data)', [path.join(here, 'render-check.mjs')])

console.log('\nALL CHECKS PASSED')
