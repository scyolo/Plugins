// GitHub authorization adapted from the MIT EAC service. One instance per
// plugin lifetime keeps the proofs alive across a webServer rebind.
import { createEacLoginLink, createEacLoginPoller, eacGatewayRoot, eacLoginStartUrl } from './eac-login.js'
import { eacNetworkDiagnostics, eacStatusFailure } from './transport.js'
import { discardResponseBody } from './response-body.js'

export function createGitHubAuth({ credentialOf, fetch, proxyStatus, launch, readUser, writeUser, clearUser }) {
  const lifetime = new AbortController()
  let generation = 0
  let current = { available: false, authorized: false, login: '' }
  const poller = createEacLoginPoller({
    credentialOf, fetch, readUser, writeUser,
    onSaved({ login, avatar, savedAt }) {
      generation++
      current = { available: true, local: true, authorized: true, login, avatar, savedAt }
    },
  })

  async function status() {
    const revision = ++generation
    const credential = credentialOf()
    if (credential?.mode !== 'worker') {
      current = { available: false, authorized: false, login: '', mode: credential?.mode ?? null }
      return current
    }
    const local = readUser()
    const base = {
      available: true, mode: 'worker', local: local !== null,
      login: local?.login ?? '', avatar: local?.avatar ?? '', savedAt: local?.savedAt ?? 0,
    }
    const url = eacGatewayRoot(credential) + '/auth/status'
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)])
    const egress = await proxyStatus(url)
    let receivedResponse = false
    let result
    try {
      const response = await fetch(url, {
        headers: { accept: 'application/json', ...(local ? { 'x-ofm-user': local.token } : {}) },
        signal,
      })
      receivedResponse = true
      const data = await response.json()
      if (!response.ok || typeof data?.authorized !== 'boolean') throw new Error('Invalid status')
      result = {
        ...base,
        configured: data.configured === true,
        required: data.required === true,
        authorized: data.authorized,
        login: typeof data.login === 'string' && data.login ? data.login : base.login,
        avatar: typeof data.avatar === 'string' && data.avatar ? data.avatar : base.avatar,
        starred: local === null ? false : typeof data.starred === 'boolean' ? data.starred : null,
        ...(data.unverified || data.lastCheckError ? { unverified: true } : {}),
        lastCheck: Number.isFinite(data.lastCheck) ? data.lastCheck : 0,
        reason: typeof data.reason === 'string' ? data.reason : null,
        repo: typeof data.repo === 'string' ? data.repo : '',
        network: { gateway: 'reachable', egress }, checkedAt: Date.now(),
      }
    } catch (error) {
      result = {
        ...base, authorized: local !== null, checkedAt: Date.now(),
        ...eacStatusFailure(error, { receivedResponse, timedOut: signal.aborted, egress }),
      }
    }
    // A late response must never restore an older account after a login or logout.
    if (revision === generation) current = result
    return current
  }

  async function start() {
    const credential = credentialOf()
    if (credential?.mode !== 'worker') return { error: 'no-lane' }
    const link = createEacLoginLink()
    const url = eacLoginStartUrl(credential, link, { browser: true })
    const prepared = await poller.prepare(link)
    if (prepared.error) return prepared
    let opened = false
    try { opened = await launch(url) === true } catch { /* leave the manual link available */ }
    return { url, link, opened }
  }

  async function logout() {
    poller.reset()
    const credential = credentialOf()
    const local = readUser()
    // Commit locally before awaiting revocation so a concurrent new login survives.
    const ok = clearUser()
    generation++
    current = { available: credential?.mode === 'worker', authorized: false, login: '', local: false }
    if (local && credential?.mode === 'worker') {
      try {
        const response = await fetch(eacGatewayRoot(credential) + '/auth/logout', {
          method: 'POST', headers: { accept: 'application/json', 'x-ofm-user': local.token },
          signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(8000)]),
        })
        discardResponseBody(response)
      } catch { /* Revocation is best effort when the gateway is offline. */ }
    }
    return { ok }
  }

  return {
    status, start, logout, poll: poller.poll, cancel: poller.cancel,
    async diagnostics() { return eacNetworkDiagnostics(await status()) },
    dispose() {
      lifetime.abort()
      poller.reset()
    },
  }
}
