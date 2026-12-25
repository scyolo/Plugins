// Cryptographic primitives the Huawei Cloud CodeArts gateway requires, built on node:crypto:
// P-256/ES256 DPoP proofs, PKCE (S256), and the SDK-HMAC-SHA256 request signature.
//
// The wire requirements come from the protocol: DPoP JWT (typ=dpop+jwt) carrying the public
// JWK, PKCE verifier of 64 random bytes, and a canonical request whose signed header set is
// every header that will be sent, lowercased and sorted.
import crypto from 'node:crypto'

export const SIGNING_ALGORITHM = 'SDK-HMAC-SHA256'

export function b64url(input) {
  return Buffer.from(input).toString('base64url')
}

export function b64urlDecode(text) {
  return Buffer.from(String(text ?? ''), 'base64url')
}

export function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex')
}

/** Fresh P-256 keypair as a private EC JWK (kty/crv/x/y/d). */
export function generateDpopKey() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = privateKey.export({ format: 'jwk' })
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d }
}

export function publicJwk(jwk) {
  return { kty: 'EC', crv: 'P-256', x: String(jwk?.x ?? ''), y: String(jwk?.y ?? '') }
}

export function isUsableDpopKey(jwk) {
  return Boolean(jwk && jwk.kty === 'EC' && jwk.crv === 'P-256' && jwk.x && jwk.y && jwk.d)
}

/** Stable identifier for a DPoP key: its public JWK thumbprint (RFC 7638 shape). */
export function dpopThumbprint(jwk) {
  const canonical = JSON.stringify({ crv: 'P-256', kty: 'EC', x: jwk.x, y: jwk.y })
  return crypto.createHash('sha256').update(canonical).digest('base64url')
}

function signEs256(jwk, signingInput) {
  const key = crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d },
    format: 'jwk',
  })
  // ieee-p1363 is JOSE's raw r||s; node/OpenSSL also normalizes S to the low half.
  return crypto.sign('sha256', Buffer.from(signingInput, 'ascii'), { key, dsaEncoding: 'ieee-p1363' })
}

/** DPoP proof JWT for one POST to `htu`. */
export function dpopProof(jwk, htu) {
  if (!isUsableDpopKey(jwk)) throw new Error('DPoP key is missing or malformed; sign in again')
  const header = { alg: 'ES256', typ: 'dpop+jwt', jwk: publicJwk(jwk) }
  const payload = {
    htm: 'POST',
    htu,
    iat: Math.floor(Date.now() / 1000),
    jti: crypto.randomBytes(16).toString('hex'),
  }
  const head = b64url(JSON.stringify(header))
  const body = b64url(JSON.stringify(payload))
  return `${head}.${body}.${b64url(signEs256(jwk, `${head}.${body}`))}`
}

/** PKCE pair: 64 random bytes of verifier, S256 challenge. */
export function pkcePair() {
  const verifier = crypto.randomBytes(64).toString('base64url')
  const challenge = crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url')
  return { verifier, challenge }
}

function rfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

function canonicalUri(pathname) {
  const segments = String(pathname || '/').split('/').map(rfc3986)
  let joined = segments.join('/')
  if (!joined.endsWith('/')) joined += '/'
  return joined
}

function canonicalQuery(search) {
  const raw = String(search || '')
  if (!raw) return ''
  const pairs = []
  for (const [key, value] of new URLSearchParams(raw)) pairs.push([key, value])
  pairs.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1))
  return pairs.map(([key, value]) => `${rfc3986(key)}=${rfc3986(value)}`).join('&')
}

function sdkDate(date = new Date()) {
  return `${date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`
}

/**
 * Sign one Huawei Cloud API request.
 * Returns the headers to send plus the Authorization value; `Host` stays in the signature but is
 * dropped from the returned headers because the HTTP client sets it itself.
 */
export function signHuaweiRequest({ method, url, headers = {}, body = '', accessKeyId, secretAccessKey, securityToken = '', date }) {
  if (!accessKeyId || !secretAccessKey) throw new Error('missing Huawei Cloud temporary AK/SK')
  const target = new URL(url)
  const stamp = sdkDate(date)
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''), 'utf8')
  const payloadHash = sha256Hex(payload)

  const signed = {}
  for (const [key, value] of Object.entries(headers)) signed[key] = String(value)
  signed['X-Sdk-Date'] = stamp
  signed['Host'] = target.host
  if (securityToken) signed['X-Security-Token'] = securityToken
  signed['X-Sdk-Content-Sha256'] = payloadHash

  const lower = {}
  for (const [key, value] of Object.entries(signed)) lower[key.toLowerCase()] = String(value).trim()
  const signedKeys = Object.keys(lower).sort()
  const canonicalHeaders = signedKeys.map(key => `${key}:${lower[key]}\n`).join('')
  const signedHeaders = signedKeys.join(';')
  const canonicalRequest = [
    String(method).toUpperCase(),
    canonicalUri(target.pathname),
    canonicalQuery(target.search),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n')
  const stringToSign = [SIGNING_ALGORITHM, stamp, sha256Hex(Buffer.from(canonicalRequest, 'utf8'))].join('\n')
  const signature = crypto.createHmac('sha256', secretAccessKey).update(stringToSign, 'utf8').digest('hex')

  const outgoing = { ...signed }
  delete outgoing.Host
  outgoing.Authorization = `${SIGNING_ALGORITHM} Access=${accessKeyId}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  return outgoing
}