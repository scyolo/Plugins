// The in-app sign-in flow: a throwaway loopback listener receives the OAuth redirect,
// the authorization code is exchanged for STS credentials, and the account is persisted.
//
// Three modes, because "click log in" was ambiguous and produced the wrong account more often
// than the right one:
//   * `add`     — sign in a *different* Huawei Cloud account. The browser is sent through the SSO
//                 logout endpoint first, otherwise the portal silently re-approves whoever is
//                 already signed in and nothing new is added;
//   * `current` — keep whatever account the browser already has and just refresh it;
//   * `relogin` — re-authorize one specific stored account (`key`), which is how a "需要重新登录"
//                 row is repaired without spawning a duplicate entry.
//
// Using a dedicated ephemeral port (instead of a route on the GUI server) keeps this flow
// independent of every other plugin's routes and closes itself when the attempt ends.
import http from 'node:http'
import { generateDpopKey, pkcePair } from './crypto.js'
import { authorizationUrl, exchangeCodeForAccount, fetchIdentity, newTicket, switchAccountUrl, CLIENT_ID } from './upstream.js'
import { normalizeAccount } from './store.js'

const LOGIN_TTL_MS = 10 * 60 * 1000

export const LOGIN_MODES = ['add', 'current', 'relogin']

const PAGE_OK = `<!doctype html><meta charset="utf-8"><title>CodeArts</title>
<body style="font:14px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif;margin:0;display:grid;place-items:center;height:100vh;background:#faf7f2;color:#28251f">
<div style="text-align:center;max-width:26rem;padding:2rem 2.5rem;border:1px solid #e8ddcc;border-radius:16px;background:#fff">
  <div style="font-size:2rem">✅</div>
  <h1 style="font-size:1.05rem;margin:.6rem 0 .4rem">登录成功</h1>
  <p style="margin:0;color:#5d564a">凭证已写入本机。回到 DeepSeek Harness 的 CodeArts 中枢即可使用，这个窗口可以关闭了。</p>
</div></body>`

const PAGE_FAIL = message => `<!doctype html><meta charset="utf-8"><title>CodeArts</title>
<body style="font:14px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif;margin:0;display:grid;place-items:center;height:100vh;background:#faf7f2;color:#28251f">
<div style="text-align:center;max-width:26rem;padding:2rem 2.5rem;border:1px solid #ecd3cc;border-radius:16px;background:#fff">
  <div style="font-size:2rem">⚠️</div>
  <h1 style="font-size:1.05rem;margin:.6rem 0 .4rem">登录未完成</h1>
  <p style="margin:0;color:#8a3f31">${String(message).replace(/[<>&]/g, '')}</p>
  <p style="margin:.8rem 0 0;color:#5d564a">回到 CodeArts 中枢重试一次。</p>
</div></body>`

/** Attribute-safe escaping for a URL placed in href / meta content. */
function attr(url) {
  return String(url).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * "The browser was signed in as somebody else."
 *
 * This page exists for one workflow, and it is the reason the mode used to feel broken: Huawei
 * Cloud keeps one SSO session per browser, so `/authorize` silently re-approves whoever is signed
 * in. Re-logging in account B while the browser holds account A therefore comes back as A — every
 * time, no matter how often you retry. The only way through is to clear the session first, which
 * is exactly what the link below does (`authui/logout?service=…` → the login form → B).
 *
 * The credentials already obtained for A are discarded (nothing is written on a mismatch), so the
 * page can promise that the account the user asked about is still untouched.
 */
const PAGE_SWITCH = ({ from, to, url }) => `<!doctype html><meta charset="utf-8"><title>CodeArts</title>
<body style="font:14px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#faf7f2;color:#28251f">
<div style="max-width:30rem;padding:2rem 2.5rem;border:1px solid #e8ddcc;border-radius:16px;background:#fff">
  <div style="font-size:2rem">🔀</div>
  <h1 style="font-size:1.05rem;margin:.6rem 0 .5rem">浏览器登录的是另一个账号</h1>
  <p style="margin:0 0 .6rem">你正在重新登录 <b>${String(to).replace(/[<>&]/g, '')}</b>，但这个浏览器当前登录的是 <b>${String(from).replace(/[<>&]/g, '')}</b>。
  华为云一个浏览器会话同时只能登录一个账号，所以授权页直接沿用了它。</p>
  <p style="margin:0 0 1rem;color:#5d564a">${String(to).replace(/[<>&]/g, '')} 的凭证<b>没有被改动</b>。点下面的按钮会先退出当前登录，再让你用目标账号登录。</p>
  <p style="margin:0 0 1rem"><a href="${attr(url)}" style="display:inline-block;padding:.55rem 1.1rem;border-radius:10px;background:#a14427;color:#fff;text-decoration:none">退出当前账号并登录 ${String(to).replace(/[<>&]/g, '')}</a></p>
  <p style="margin:0;color:#87847a;font-size:.85rem">也可以回到 DeepSeek Harness 的 CodeArts 中枢，在提示条上点「改用目标账号登录」。</p>
</div></body>`

function closeServer(server) {
  return new Promise(resolve => {
    try {
      server.close(() => resolve())
    } catch {
      resolve()
    }
  })
}

function normalizeMode(value) {
  const mode = String(value ?? '').trim()
  if (LOGIN_MODES.includes(mode)) return mode
  // `switchAccount: true` was the v1 spelling of "add another".
  return 'current'
}

/**
 * Re-point an open attempt at the SSO-logout variant of its own authorize URL.
 *
 * Why the same attempt can be retried: the loopback server, the redirect URI, the PKCE verifier
 * and the DPoP key are all still valid — only the portal ticket changes, and it is minted fresh
 * here. So the second authorization lands on the very same callback and completes the attempt the
 * user already started, instead of asking them to go back and click 「重新登录」 again (which is
 * exactly what did not work before, because their browser session never became the target).
 *
 * Returns '' when there is nothing left to try: escalating twice would just log the user out
 * again and lead back to the same refusal.
 */
function escalate(attempt) {
  if (attempt.escalated) return ''
  if (!attempt.port || !attempt.challenge) return ''
  attempt.escalated = true
  const ticket = newTicket()
  attempt.authorizeUrl = authorizationUrl({ port: attempt.port, challenge: attempt.challenge, ticketId: ticket.ticketId })
  attempt.switchUrl = switchAccountUrl(attempt.authorizeUrl)
  attempt.switchAccount = true
  return attempt.switchUrl
}

export class LoginManager {
  /**
   * `exchange` and `identity` exist as a seam for `test/switch-account.mjs`: the callback path can
   * then be driven without reaching the real STS endpoint. Production never passes them.
   */
  constructor({ log, onAccount, exchange, identity }) {
    this.log = log ?? (() => {})
    this.onAccount = onAccount
    this.exchange = exchange ?? exchangeCodeForAccount
    this.identity = identity ?? fetchIdentity
    this.attempts = new Map()
  }

  /**
   * Start one attempt and return the URL the user must open.
   *
   * Only `add` pre-clears the SSO session. A `relogin` deliberately starts on the plain authorize
   * page, because in the normal case the browser *is* signed in as the account being repaired and
   * making the user type their password again would be pure friction. The case where it is not —
   * and the reason this used to feel broken — is handled by `escalate()` below: the plain page
   * silently re-approves the account that is already signed in, the callback notices the identity
   * does not match the target, and nothing is written.
   */
  async start({ mode = 'current', key = '', label = '' } = {}) {
    this.gc()
    const resolved = normalizeMode(mode)
    const targetKey = resolved === 'relogin' ? String(key || '') : ''
    const ticket = newTicket()
    const { verifier, challenge } = pkcePair()
    const dpopKey = generateDpopKey()
    const attempt = {
      id: ticket.ticketId,
      status: 'pending',
      message: resolved === 'add'
        ? '等待浏览器用另一个华为云账号完成授权…'
        : resolved === 'relogin'
          ? `等待浏览器重新授权账号 ${label || targetKey.slice(0, 8) || '（未指定）'}…`
          : '等待浏览器完成授权…',
      createdAt: Date.now(),
      mode: resolved,
      switchAccount: resolved === 'add',
      targetKey,
      targetLabel: String(label || ''),
      verifier,
      challenge,
      port: 0,
      escalated: false,
      switchUrl: '',
      dpopKey,
      url: '',
      server: null,
    }

    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== '/oauth/callback') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('not found')
        return
      }
      const code = url.searchParams.get('code') ?? ''
      const failure = url.searchParams.get('error_description') || url.searchParams.get('error') || ''
      const send = (status, html) => {
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(html)
      }

      if (!code) {
        attempt.status = 'failed'
        attempt.message = failure || '授权回调里没有 code'
        send(400, PAGE_FAIL(attempt.message))
        this.log(`login failed: ${attempt.message}`)
        return
      }

      try {
        const token = await this.exchange({
          code,
          verifier: attempt.verifier,
          redirectUri: attempt.redirectUri,
          dpopJwk: attempt.dpopKey,
        })
        let identity = { userId: '', userName: '', domainId: '' }
        try {
          identity = await this.identity(token)
        } catch (error) {
          this.log(`identity lookup failed (using fallback key): ${error?.message}`)
        }
        const key = identity.userId || token.userId || ticket.ticketId
        const account = normalizeAccount({
          key,
          userId: identity.userId || token.userId,
          userName: identity.userName || token.userName,
          domainId: identity.domainId || token.domainId,
          label: identity.userName || token.userName || key.slice(0, 8),
          securityToken: token.securityToken,
          accessKeyId: token.accessKeyId,
          secretAccessKey: token.secretAccessKey,
          expiration: token.expiration,
          refreshToken: token.refreshToken,
          dpopPrivateKey: token.dpopKey,
          clientId: CLIENT_ID,
          storedAt: new Date().toISOString(),
        })
        // The caller persists the account and reports what actually happened; that decides the
        // message, because "clicked log in, nothing changed" is the confusing case this exists for.
        const outcome = await this.onAccount?.(account, { mode: attempt.mode, targetKey }) ?? {}
        const created = outcome.created !== false
        const refreshed = outcome.refreshed === true
        const mismatch = outcome.mismatch === true
        const label = account.userName || account.label || key
        attempt.created = created
        attempt.refreshed = refreshed
        attempt.account = { key, label }

        // --- the browser was signed in as somebody else --------------------- //
        // `onAccount` has already declined to persist anything, so the target account is exactly
        // as it was. What is left is to give the user a way forward that actually works: a link
        // through the SSO logout for *this same attempt*, so the second callback lands here too.
        if (mismatch) {
          const targetLabel = outcome.targetLabel || attempt.targetLabel || targetKey.slice(0, 8)
          attempt.mismatch = true
          const switchUrl = escalate(attempt)
          if (switchUrl) {
            // Stay `pending`: the attempt is not finished, it is waiting for the right account.
            attempt.status = 'pending'
            attempt.message = `浏览器当前登录的是 ${label}，不是目标账号 ${targetLabel}；`
              + `已准备好一条「先退出当前账号」的授权链接，点它并用 ${targetLabel} 登录即可。`
            send(200, PAGE_SWITCH({ from: label, to: targetLabel, url: switchUrl }))
            this.log(`relogin target mismatch (${label} != ${targetKey.slice(0, 8)}): escalated through SSO logout, nothing written`)
            return
          }
          // Already escalated once: say plainly what to do instead of looping.
          attempt.status = 'done'
          attempt.message = `浏览器登录的是另一个账号 ${label}，没有覆盖目标账号 ${targetLabel}。`
            + '自动切换已经用过一次；请手动退出华为云登录，或在无痕窗口打开该行「重新登录」的链接。'
          send(200, PAGE_OK)
          this.log(`relogin target mismatch (${label} != ${targetKey.slice(0, 8)}): already escalated, giving up`)
          return
        }

        attempt.mismatch = false
        attempt.status = 'done'
        if (attempt.mode === 'relogin' && refreshed) {
          attempt.message = `账号 ${label} 已重新登录，保活已恢复`
        } else if (attempt.mode === 'add' && !created) {
          attempt.message = `还没有换成新账号：浏览器仍然沿用了 ${label}。请再点一次「添加账号」，并在登录页选择「使用其他账号登录」；或者用无痕窗口打开授权链接登录。`
        } else if (created) {
          attempt.message = `已新增账号 ${label}`
        } else {
          attempt.message = `账号 ${label} 已在列表中，凭证已刷新`
        }
        send(200, PAGE_OK)
        this.log(`signed in ${label} (mode ${attempt.mode}${created ? ', new account' : ', existing account'})`)

      } catch (error) {
        attempt.status = 'failed'
        attempt.message = String(error?.message ?? error)
        send(500, PAGE_FAIL(attempt.message))
        this.log(`login exchange failed: ${attempt.message}`)
      }
    })

    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const port = server.address().port
    attempt.server = server
    attempt.port = port
    attempt.redirectUri = `http://127.0.0.1:${port}/oauth/callback`
    attempt.authorizeUrl = authorizationUrl({ port, challenge, ticketId: ticket.ticketId })
    // Adding an account = clear the SSO session first, then land on the same authorization page.
    attempt.url = attempt.switchAccount ? switchAccountUrl(attempt.authorizeUrl) : attempt.authorizeUrl
    attempt.expiresAt = attempt.createdAt + LOGIN_TTL_MS

    this.attempts.set(attempt.id, attempt)
    // Keep the port alive only while the attempt can still finish.
    attempt.timer = setTimeout(() => {
      if (attempt.status === 'pending') {
        attempt.status = 'expired'
        attempt.message = '授权超时，请重新点击登录'
      }
      closeServer(server).catch(() => {})
    }, LOGIN_TTL_MS)
    attempt.timer.unref?.()

    return {
      state: attempt.id,
      url: attempt.url,
      authorizeUrl: attempt.authorizeUrl,
      mode: attempt.mode,
      switchAccount: attempt.switchAccount,
      targetKey: attempt.targetKey,
    }
  }

  status(state) {
    this.gc()
    const attempt = this.attempts.get(String(state ?? ''))
    if (!attempt) return { status: 'expired', message: '登录会话不存在或已过期' }
    if (attempt.status !== 'pending' && attempt.server) {
      closeServer(attempt.server).catch(() => {})
      attempt.server = null
    }
    return {
      status: attempt.status,
      message: attempt.message,
      mode: attempt.mode,
      switchAccount: attempt.switchAccount,
      // The three outcome flags are what let the card tell "added a new account" apart from
      // "signed in again as the same one" and from "the browser ignored the account switch".
      created: attempt.created === true,
      refreshed: attempt.refreshed === true,
      mismatch: attempt.mismatch === true,
      targetKey: attempt.targetKey || '',
      account: attempt.account ?? null,
      authorizeUrl: attempt.authorizeUrl ?? '',
      /**
       * The way out of a mismatch: a logout-first authorize URL for this same attempt. The card
       * renders it as 「改用目标账号登录」 while the attempt is still pending, and the completion
       * arrives through the ordinary poll because the loopback server stays open.
       */
      switchUrl: attempt.switchUrl || '',
      escalated: attempt.escalated === true,
    }
  }

  /** Drop finished attempts once their status has been read. */
  gc() {
    const now = Date.now()
    for (const [id, attempt] of this.attempts) {
      const done = attempt.status !== 'pending'
      const stale = now - attempt.createdAt > LOGIN_TTL_MS * 2
      if (done && stale) {
        if (attempt.server) closeServer(attempt.server).catch(() => {})
        this.attempts.delete(id)
      }
    }
  }

  async closeAll() {
    for (const attempt of this.attempts.values()) {
      clearTimeout(attempt.timer)
      if (attempt.server) await closeServer(attempt.server).catch(() => {})
    }
    this.attempts.clear()
  }
}
