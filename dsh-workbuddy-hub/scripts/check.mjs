// One command for the whole browser-bundle gate:
//   node scripts/check.mjs        (lint → build → syntax → render all modules)
// Add `--fast` to skip the render pass (it needs the live gateway on :51997).
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const fast = process.argv.includes('--fast')

function run(label, args) {
  process.stdout.write(`\n=== ${label}\n`)
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', cwd: path.resolve(here, '..') })
  if (result.status !== 0) {
    console.error(`\nFAILED at: ${label}`)
    process.exit(result.status || 1)
  }
}

run('lint sources', [path.join(here, 'lint-client.mjs')])
run('build client.js', [path.join(here, 'build-client.mjs')])
run('syntax check', ['--check', path.resolve(here, '..', 'client.js')])
run('realm sharing (总览 → 网关)', [path.join(here, 'realm-sharing-check.mjs')])
run('credit settle (签到后积分刷新)', [path.join(here, 'credit-settle-check.mjs')])
run('default page size (10 rows)', [path.join(here, 'default-limit-check.mjs')])
run('account row layout (two lines)', [path.join(here, 'account-layout-check.mjs')])
run('css cascade (white button text)', [path.join(here, 'css-cascade-check.mjs')])
if (!fast) run('auth persistence (免密登录)', [path.join(here, 'auth-persistence-check.mjs')])
if (!fast) run('credit settle live (真机签到 → 积分刷新)', [path.join(here, 'credit-settle-live-check.mjs')])
if (!fast) run('credit UI (快照提示 / 刷新入口)', [path.join(here, 'credit-ui-check.mjs')])
if (!fast) run('render every module (live data)', [path.join(here, 'render-check.mjs')])

console.log('\nALL CHECKS PASSED')
