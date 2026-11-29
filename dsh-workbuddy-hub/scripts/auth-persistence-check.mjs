// Authentication persistence check.
//
// The user asked to type the panel password once. Two independent things must
// hold for that:
//   1. the session token is cached to disk, so a DSH restart needs no password;
//   2. the gateway process is NOT killed when the plugin is reloaded, or the
//      token (which the gateway only keeps in memory) dies with it.
//
// Run: node scripts/auth-persistence-check.mjs
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const source = fs.readFileSync(path.join(root, 'index.js'), 'utf8')

const problems = []

// ---- 1. the token cache exists and is wired in -----------------------------
if (!/function tokenPath\(/.test(source)) {
  problems.push('tokenPath() is missing: the panel token has nowhere to persist')
}
if (!/writeCachedToken\(\)/.test(source)) {
  problems.push('writeCachedToken() is missing: a successful login would not be saved')
}
if (!/tokenFile:\s*tokenPath\(\)/.test(source)) {
  problems.push('client.configure() does not receive tokenFile, so the cache is never read')
}
// login must persist, and logout must drop the cache.
const loginBlock = source.slice(source.indexOf('route(ROUTES.login'), source.indexOf('route(ROUTES.logout'))
if (!/saveConfig\(current\)/.test(loginBlock)) {
  problems.push('the login route does not save the config, so the password is forgotten')
}
const logoutBlock = source.slice(source.indexOf('route(ROUTES.logout'), source.indexOf('route(ROUTES.logout') + 900)
if (!/forgetToken\(\)/.test(logoutBlock)) {
  problems.push('logout does not clear the cached token, so signing out would silently sign back in')
}

// ---- 2. the gateway must outlive the plugin -------------------------------
const cleanup = source.slice(source.indexOf('ctx.effect(() => () => {'), source.indexOf('ctx.effect(() => () => {') + 900)
if (/processes\.stop\(\)/.test(cleanup)) {
  problems.push('plugin cleanup still stops the gateway: reloading the plugin would kill it')
}
if (!/detached:\s*true/.test(source)) {
  problems.push('the gateway is not spawned detached, so DSH exiting can take it down')
}

// ---- 3. a reloaded plugin can still manage that process --------------------
if (!/recordPid\(/.test(source)) problems.push('start() does not record the gateway PID')
if (!/findGatewayByPort\(/.test(source)) problems.push('there is no fallback to find the gateway by port')

// ---- 4. live: the cached token is actually accepted ----------------------
function readConfig() {
  try {
    const file = path.join(os.homedir(), '.dsh', 'workbuddy-hub', 'config.json')
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

const config = readConfig()
const baseUrl = String(config.baseUrl || 'http://127.0.0.1:8788')
const tokenFile = path.join(os.homedir(), '.dsh', 'workbuddy-hub', 'panel-token.json')

function request(url, headers) {
  return new Promise(resolve => {
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      resolve({ status: 0 })
      return
    }
    const req = http.request({
      host: parsed.hostname,
      port: parsed.port || 80,
      path: `${parsed.pathname}${parsed.search}`,
      method: 'GET',
      headers: headers || {},
      timeout: 8000,
    }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', () => resolve({ status: 0 }))
    req.on('timeout', () => { req.destroy(); resolve({ status: 0 }) })
    req.end()
  })
}

const health = await request(`${baseUrl}/health`)
if (health.status !== 200) {
  console.log(`  网关当前不可达（${baseUrl}），跳过在线令牌校验`)
} else {
  let token = ''
  try {
    token = String(JSON.parse(fs.readFileSync(tokenFile, 'utf8')).token || '')
  } catch {
    token = ''
  }
  if (!token) {
    problems.push('no cached panel token on disk: the next activation would ask for the password again')
  } else {
    const cached = await request(`${baseUrl}/accounts?realm=all`, { 'X-Panel-Token': token })
    if (cached.status === 200) {
      console.log('  缓存令牌被网关接受：重启 DSH 后无需再输密码 ✓')
    } else {
      // A gateway restart invalidates every token; that is exactly the case the
      // stored password exists for, so this is a warning rather than a failure.
      console.log(`  缓存令牌已被网关作废（HTTP ${cached.status}）—— 将由已存密码自动重新登录`)
      if (!config.panelPassword) {
        problems.push('token is stale AND no password is stored: the panel would have to ask')
      } else {
        console.log('  已存面板密码存在：下次激活会自动重新登录 ✓')
      }
    }
  }
}

if (problems.length === 0) {
  console.log('\nRESULT: 登录状态可持久化，插件重载不再杀掉网关')
  process.exit(0)
}
console.log('\nRESULT: FAILED')
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)