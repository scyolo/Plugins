import { createGitHubAuth } from './auth.js'
import { eacLoginFailure } from './eac-login.js'
import { clearEacUser, readEacUser, writeEacUser } from './eac-user.js'
import { openExternal } from './open-external.js'
import { directFetch, eacProxyStatus } from './transport.js'
import { connectionAdmissionView, rejectionFor, structuralRejection } from './trust.js'
import { unlockSealedLane } from './vault.js'

const PREFIX = '/api/workbuddy-hub/clients/eac/'
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

function send(res, status, data) {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

export function applyGitHub(ctx) {
  const auth = createGitHubAuth({
    credentialOf() {
      const profile = ctx.get?.('profileContext')
      return unlockSealedLane({ profileName: typeof profile?.name === 'string' ? profile.name : undefined })
    },
    fetch: directFetch, proxyStatus: eacProxyStatus, launch: openExternal,
    readUser: readEacUser, writeUser: writeEacUser, clearUser: clearEacUser,
  })
  ctx.effect(() => auth.dispose, 'workbuddy-github: authorization')

  // The connection service can appear after the plugin and be replaced at runtime.
  let admittedConnection
  ctx.inject(['connection', 'connection.authentication'], scoped => {
    if (!scoped.get) return
    scoped.effect(() => {
      admittedConnection = scoped.get('connection')
      return () => { admittedConnection = undefined }
    }, 'workbuddy-github: connection trust')
  })
  const connection = connectionAdmissionView(() => admittedConnection ?? ctx.get?.('connection'))

  ctx.inject(['webServer'], scoped => {
    const owner = scoped.effect ? scoped : ctx
    function register(method, path, run) {
      const handler = async (req, res, peer) => {
        if (!LOCAL.has(req.socket?.remoteAddress) || !req.headers || structuralRejection(req)) {
          return send(res, 403, { error: 'forbidden' })
        }
        const rejection = rejectionFor(req, connection, undefined, peer)
        if (rejection !== undefined) {
          const error = rejection === 401 ? 'unauthorized' : rejection === 503 ? 'admission unavailable' : 'forbidden'
          return send(res, rejection, { error })
        }
        if (req.method !== method) return send(res, 405, { error: 'method-not-allowed' })
        try {
          const link = new URL(req.url, 'http://localhost').searchParams.get('link') ?? ''
          const { status, body } = eacLoginFailure(await run(link))
          send(res, status, body)
        } catch {
          send(res, 500, { error: 'authorization unavailable', code: 'EAC_GATEWAY_FAILED' })
        }
      }
      owner.effect(() => scoped.webServer.register({
        kind: 'exact', path: PREFIX + path, auth: 'required', handler,
      }), 'workbuddy-github: ' + path)
    }
    register('GET', 'status', auth.status)
    register('GET', 'diagnostics', auth.diagnostics)
    register('POST', 'login/start', auth.start)
    register('GET', 'login/poll', auth.poll)
    register('POST', 'login/cancel', auth.cancel)
    register('POST', 'logout', auth.logout)
  })
}
