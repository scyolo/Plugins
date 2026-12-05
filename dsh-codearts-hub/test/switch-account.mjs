// The three sign-in modes, driven through the real loopback callback.
//
// "Click log in" used to be one ambiguous action: the portal's /authorize page has no login form
// of its own, so with a live browser session it silently re-approves whoever is already signed
// in. That is why v2 splits it into three explicit modes:
//   * `add`     — a *different* Huawei Cloud account: the browser is sent through the SSO logout
//                 endpoint first, otherwise nothing new is ever added;
//   * `current` — keep the browser's session and just refresh that account;
//   * `relogin` — re-authorize one stored account (`key`), which repairs a 需要重新登录 row
//                 without spawning a duplicate.
//
// The STS exchange and the identity lookup are injected, so this runs offline and touches no real
// credential.
import assert from 'node:assert/strict'
import http from 'node:http'
import { LoginManager, LOGIN_MODES } from '../lib/login.js'
import { AUTH_HOST, PORTAL_HOST, switchAccountUrl } from '../lib/upstream.js'

let failures = 0
const check = (label, condition, detail) => {
  if (condition) { console.log('PASS  ' + label); return }
  failures++
  console.log('FAIL  ' + label + (detail ? '  → ' + detail : ''))
}

const get = url => new Promise((resolve, reject) => {
  http.get(url, res => {
    const chunks = []
    res.on('data', chunk => chunks.push(chunk))
    res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }))
  }).on('error', reject)
})

/** A token document shaped like the STS one, so normalizeAccount() accepts it. */
const fakeToken = () => ({
  securityToken: 'sts-token',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'SECRETEXAMPLE',
  expiration: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
  refreshToken: 'refresh-token',
  userId: '',
  userName: '',
  dpopKey: { kty: 'EC' },
})

/**
 * Drive one full attempt: start it in `mode`, hit the loopback callback the portal would hit,
 * and report what the card would be told.
 */
async function attempt({ mode, key, label, identity, onAccount, exchange, query = 'code=test-code' }) {
  const handedAccounts = []
  const manager = new LoginManager({
    onAccount: async (account, context) => {
      handedAccounts.push({ account, context })
      return onAccount(account, context)
    },
    exchange: exchange ?? (async () => fakeToken()),
    identity: identity ?? (async () => ({ userId: 'u-1', userName: 'alice', domainId: 'd' })),
  })
  const started = await manager.start({ mode, key, label })
  // Snapshot the pending state before the callback lands: the pending message is what the card
  // shows while the browser is open.
  const pending = manager.status(started.state)
  const port = Number(new URL(started.authorizeUrl).searchParams.get('port'))
  const response = await get(`http://127.0.0.1:${port}/oauth/callback?${query}`)
  const status = manager.status(started.state)
  await manager.closeAll()
  return { started, pending, response, status, handedAccounts }
}

// --- 1. mode shapes --------------------------------------------------------
check('LOGIN_MODES is exactly add / current / relogin',
  JSON.stringify(LOGIN_MODES) === JSON.stringify(['add', 'current', 'relogin']), JSON.stringify(LOGIN_MODES))

{
  const plain = await attempt({
    mode: 'current',
    onAccount: async () => ({ created: false, refreshed: true }),
  })
  check('current mode opens the CodeArts portal authorize page',
    plain.started.url.startsWith(PORTAL_HOST + '/authorize?'), plain.started.url)
  check('current mode does not clear the SSO session',
    plain.started.switchAccount === false && plain.started.mode === 'current', JSON.stringify(plain.started))
  check('current mode has no target account', plain.started.targetKey === '')
}

{
  // No mode at all is the conservative default: reuse the browser session.
  const implicit = await attempt({ onAccount: async () => ({ created: true }) })
  check('a missing mode defaults to current', implicit.started.mode === 'current', implicit.started.mode)
  const unknown = await attempt({ mode: 'whatever', onAccount: async () => ({ created: true }) })
  check('an unknown mode falls back to current too', unknown.started.mode === 'current', unknown.started.mode)
}

{
  const switching = await attempt({ mode: 'add', onAccount: async () => ({ created: false }) })
  check('add mode starts at the Huawei Cloud SSO logout endpoint',
    switching.started.url.startsWith(AUTH_HOST + '/authui/logout?service='), switching.started.url)
  const service = new URL(switching.started.url).searchParams.get('service')
  check('the logout call returns to the authorize page', String(service).startsWith(PORTAL_HOST + '/authorize?'), String(service))
  check('the authorize URL inside service is the same attempt',
    new URL(String(service)).searchParams.get('ticket_id') === switching.started.state, String(service))
  check('add mode is flagged as a session switch',
    switching.started.switchAccount === true && switching.started.mode === 'add', JSON.stringify(switching.started))
  check('switchAccountUrl keeps the service URL intact when decoded',
    decodeURIComponent(switchAccountUrl('https://x/y?a=1&b=2').split('service=')[1]) === 'https://x/y?a=1&b=2')
}

{
  const relogin = await attempt({
    mode: 'relogin',
    key: 'u-2',
    label: '副号',
    identity: async () => ({ userId: 'u-2', userName: 'bob', domainId: 'd' }),
    onAccount: async () => ({ created: false, refreshed: true }),
  })
  check('relogin mode does NOT clear the SSO session',
    relogin.started.url === relogin.started.authorizeUrl && relogin.started.switchAccount === false,
    relogin.started.url)
  check('relogin carries the target account key', relogin.started.targetKey === 'u-2', relogin.started.targetKey)
  check('relogin mode names the account it is repairing in the pending message',
    relogin.started.mode === 'relogin'
    && relogin.pending.status === 'pending'
    && /重新授权账号 副号/.test(relogin.pending.message ?? ''),
    `${relogin.pending.status}: ${relogin.pending.message}`)
  check('the callback is told which account it is supposed to repair',
    relogin.handedAccounts[0]?.context?.mode === 'relogin' && relogin.handedAccounts[0]?.context?.targetKey === 'u-2',
    JSON.stringify(relogin.handedAccounts[0]?.context))
  const missingKey = await attempt({ mode: 'relogin', onAccount: async () => ({ created: true }) })
  check('relogin without a key still starts and says so', missingKey.started.targetKey === '' && missingKey.started.mode === 'relogin')
}

// --- 2. what the card is told after the callback --------------------------
{
  const created = await attempt({ mode: 'current', onAccount: async () => ({ created: true }) })
  check('callback answers the browser with 200', created.response.status === 200, String(created.response.status))
  check('a new account is reported as created',
    created.status.status === 'done' && created.status.created === true && created.status.refreshed === false,
    JSON.stringify(created.status))
  check('the created message names the account', String(created.status.message).includes('已新增账号 alice'), created.status.message)
  check('status carries the account for the card',
    created.status.account?.label === 'alice' && created.status.account?.key === 'u-1', JSON.stringify(created.status.account))
  check('status carries the authorize URL so the link can be copied',
    String(created.status.authorizeUrl).startsWith(PORTAL_HOST + '/authorize?'), String(created.status.authorizeUrl))
  check('status carries the mode back to the card', created.status.mode === 'current')

  const account = created.handedAccounts[0].account
  check('the exchanged credential is normalized before it is stored',
    account.key === 'u-1'
    && account.userName === 'alice'
    && account.securityToken === 'sts-token'
    && account.token === 'sts-token'
    && account.refreshToken === 'refresh-token'
    && account.accessKeyId === 'AKIDEXAMPLE'
    && account.autoRenew === true
    && account.clientId === 'codearts-agent',
    JSON.stringify({ key: account.key, securityToken: account.securityToken, autoRenew: account.autoRenew }))
}

{
  const refreshed = await attempt({ mode: 'current', onAccount: async () => ({ created: false, refreshed: true }) })
  check('an existing account is reported as refreshed, not created',
    refreshed.status.created === false && refreshed.status.refreshed === true, JSON.stringify(refreshed.status))
  check('the refreshed message says the record was already there',
    String(refreshed.status.message).includes('已在列表中，凭证已刷新'), refreshed.status.message)
}

{
  const stuck = await attempt({ mode: 'add', onAccount: async () => ({ created: false, refreshed: true }) })
  check('add mode that kept the same account is called out instead of pretending',
    String(stuck.status.message).includes('还没有换成新账号'), stuck.status.message)
  check('the add-mode hint offers both workarounds',
    String(stuck.status.message).includes('使用其他账号登录') && String(stuck.status.message).includes('无痕'),
    stuck.status.message)
}

{
  const repaired = await attempt({
    mode: 'relogin',
    key: 'u-2',
    label: '副号',
    identity: async () => ({ userId: 'u-2', userName: 'bob', domainId: 'd' }),
    onAccount: async () => ({ created: false, refreshed: true }),
  })
  check('a repaired relogin says the account was re-authorized',
    String(repaired.status.message).includes('已重新登录，保活已恢复'), repaired.status.message)
  check('a repaired relogin is not reported as created or mismatched',
    repaired.status.created === false && repaired.status.mismatch === false, JSON.stringify(repaired.status))
}

{
  // The bug this covers: Huawei Cloud keeps ONE SSO session per browser, so re-logging in account
  // B while the browser holds account A comes back as A — every single time. The plugin used to
  // persist A and tell the user to "try again", which could never work. Now the mismatch writes
  // nothing and the same attempt is re-pointed at the SSO-logout variant of its own authorize URL.
  const handed = []
  let phase = 1
  const manager = new LoginManager({
    // A is signed in for the first callback; the escalated retry comes back as B.
    identity: async () => (phase === 1
      ? { userId: 'u-A', userName: 'alice', domainId: 'd' }
      : { userId: 'u-B', userName: 'bob', domainId: 'd' }),
    exchange: async () => fakeToken(),
    onAccount: async (account, context) => {
      handed.push({ account, context })
      // The host refuses to persist a mismatched identity; this mirrors that decision.
      if (context.mode === 'relogin' && context.targetKey && account.key !== context.targetKey) {
        return { created: false, refreshed: false, mismatch: true, targetLabel: '副号' }
      }
      return { created: false, refreshed: true }
    },
  })
  const started = await manager.start({ mode: 'relogin', key: 'u-B', label: '副号' })
  const port = Number(new URL(started.authorizeUrl).searchParams.get('port'))
  const firstTicket = new URL(started.authorizeUrl).searchParams.get('ticket_id')

  const firstResponse = await get(`http://127.0.0.1:${port}/oauth/callback?code=code-A`)
  const afterFirst = manager.status(started.state)

  check('a relogin that lands on another account stays OPEN instead of finishing',
    afterFirst.status === 'pending', JSON.stringify(afterFirst))
  check('it is flagged as a mismatch', afterFirst.mismatch === true)
  check('it hands back a logout-first URL for the SAME attempt',
    afterFirst.switchUrl.startsWith(AUTH_HOST + '/authui/logout?service='), afterFirst.switchUrl)
  check('the switch URL keeps this attempt\'s callback port',
    Number(new URL(new URL(afterFirst.switchUrl).searchParams.get('service')).searchParams.get('port')) === port,
    afterFirst.switchUrl)
  check('the switch URL mints a fresh portal ticket',
    new URL(new URL(afterFirst.switchUrl).searchParams.get('service')).searchParams.get('ticket_id') !== firstTicket)
  check('the card is told which account it is switching to',
    String(afterFirst.message).includes('alice') && String(afterFirst.message).includes('副号'),
    afterFirst.message)
  check('the browser page explains the session reuse and offers the switch',
    String(firstResponse.body).includes('浏览器登录的是另一个账号')
    && String(firstResponse.body).includes('authui/logout'),
    String(firstResponse.status))
  check('the mismatched identity was handed to the host but never persisted by it',
    handed.length === 1 && handed[0].account.key === 'u-A' && afterFirst.created === false && afterFirst.refreshed === false,
    JSON.stringify(handed.map(item => item.account.key)))

  // --- phase 2: the escalated retry lands on the target --------------------
  phase = 2
  const secondResponse = await get(`http://127.0.0.1:${port}/oauth/callback?code=code-B`)
  const afterSecond = manager.status(started.state)
  await manager.closeAll()

  check('the escalated retry completes the same attempt', secondResponse.status === 200, String(secondResponse.status))
  check('the target account is now the one that was signed in',
    afterSecond.status === 'done' && afterSecond.account?.key === 'u-B', JSON.stringify(afterSecond.account))
  check('the mismatch flag is cleared once the right account lands',
    afterSecond.mismatch === false && afterSecond.refreshed === true, JSON.stringify(afterSecond))
  check('the card reports the repair', String(afterSecond.message).includes('已重新登录，保活已恢复'), afterSecond.message)
  check('exactly two exchanges happened: the wrong one and the right one', handed.length === 2,
    JSON.stringify(handed.map(item => item.account.key)))
}

{
  // Escalation happens at most once: a second mismatch must end the attempt with instructions
  // instead of bouncing the user through the logout endpoint forever.
  const manager = new LoginManager({
    identity: async () => ({ userId: 'u-A', userName: 'alice', domainId: 'd' }),
    exchange: async () => fakeToken(),
    onAccount: async () => ({ created: false, refreshed: false, mismatch: true, targetLabel: '副号' }),
  })
  const started = await manager.start({ mode: 'relogin', key: 'u-B', label: '副号' })
  const port = Number(new URL(started.authorizeUrl).searchParams.get('port'))
  await get(`http://127.0.0.1:${port}/oauth/callback?code=code-1`)
  const second = await get(`http://127.0.0.1:${port}/oauth/callback?code=code-2`)
  const status = manager.status(started.state)
  await manager.closeAll()

  check('a second mismatch ends the attempt instead of looping',
    status.status === 'done' && status.mismatch === true, JSON.stringify(status))
  check('the give-up message says what to do by hand',
    String(status.message).includes('自动切换已经用过一次') && String(status.message).includes('无痕'),
    status.message)
  check('the browser is answered, not left hanging', second.status === 200, String(second.status))
}

{
  // The identity endpoint can be down while the token exchange still succeeded: fall back to the
  // token's own user id, and only then to the attempt id.
  const fallback = await attempt({
    identity: async () => { throw new Error('identity endpoint down') },
    exchange: async () => ({ ...fakeToken(), userId: 'u-token', userName: 'token-user' }),
    onAccount: async () => ({ created: true }),
  })
  check('a failed identity lookup still signs the account in',
    fallback.status.status === 'done' && fallback.handedAccounts[0].account.key === 'u-token',
    JSON.stringify({ status: fallback.status.status, key: fallback.handedAccounts[0]?.account?.key }))
}

// --- 3. failures never hang -----------------------------------------------
{
  const manager = new LoginManager({ onAccount: async () => ({ created: true }) })
  const started = await manager.start({ mode: 'add' })
  const port = Number(new URL(started.authorizeUrl).searchParams.get('port'))
  const response = await get(`http://127.0.0.1:${port}/oauth/callback?error=access_denied&error_description=user+cancelled`)
  const status = manager.status(started.state)
  await manager.closeAll()
  check('cancelled authorization answers 400', response.status === 400, String(response.status))
  check('cancelled authorization surfaces the portal reason',
    status.status === 'failed' && String(status.message).includes('user cancelled'), JSON.stringify(status))
}

{
  const manager = new LoginManager({ onAccount: async () => ({ created: true }) })
  const started = await manager.start({ mode: 'current' })
  const port = Number(new URL(started.authorizeUrl).searchParams.get('port'))
  const wrongPath = await get(`http://127.0.0.1:${port}/not-the-callback`)
  await manager.closeAll()
  check('a request to the wrong path is a 404, not a sign-in', wrongPath.status === 404, String(wrongPath.status))
}

{
  const manager = new LoginManager({ onAccount: async () => ({ created: true }) })
  await manager.start({ mode: 'current' })
  const status = manager.status('not-a-real-state')
  await manager.closeAll()
  check('an unknown state is expired', status.status === 'expired', JSON.stringify(status))
  check('an unknown state explains itself', String(status.message).length > 0)
}

console.log('\n' + (failures === 0 ? 'ALL PASS' : failures + ' FAILED'))
process.exit(failures === 0 ? 0 : 1)
