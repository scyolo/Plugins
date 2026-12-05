# Huawei Cloud CodeArts Model Gateway — Reverse-Engineered Protocol Specification

**Audience:** an engineer reimplementing a working client in plain JavaScript (Node ≥ 18, no
third-party crypto libraries — `node:crypto` + `fetch` are enough).

**Status:** reconstructed from two independent production implementations that both work
against the live gateway. Everything below is observed behaviour, not vendor documentation.
Where the two implementations disagree, both variants are given and the recommended one is
marked.

**Secrets:** every credential, token, key or identifier that is account-specific is written
as `<redacted>`. No real token value appears in this document.

---

## 0. Source map (what backs each claim)

| Tag | Source | Notes |
| --- | --- | --- |
| **PY** | `wb-proxy/wb_codearts.py` (3014 lines) + `wb_codearts_crypto.py` | The user's Python proxy. Signs, chats, discovers models, does OAuth. |
| **JS-A** | `dsh-wb-hubs/lib/auth-*.mjs` | OAuth + DPoP + credential store. |
| **JS-U** | `dsh-wb-hubs/lib/upstream-*.mjs` | Signer, chat stream, model discovery, error catalogue. |
| **JS-S** | `dsh-wb-hubs/lib/index.mjs` | Account pool, shim retry/rotation logic, queue gate. |
| **DOC** | `dsh-wb-hubs/README.md`, `CHANGELOG.md` | Dated measurements and behavioural notes. |

Both clients talk to the same gateway, and each was validated by live traffic, so
"both agree" means "high confidence". Date stamps in the source comments are meaningful:
several upstream limits drifted during 2026 and the older values are now wrong.

---

## 1. Hosts, endpoints and global constants

```
SNAP_HOST     = https://snap-access.cn-north-4.myhuaweicloud.com
STS_HOST      = https://sts.cn-north-4.myhuaweicloud.com
BENEFIT_HOST  = https://opengw.developer.huaweicloud.com
PORTAL        = https://codearts.huaweicloud.com/portal
```

| Purpose | Method | Path | Host |
| --- | --- | --- | --- |
| OAuth authorize (browser) | GET | `/portal/authorize?…` | `codearts.huaweicloud.com` |
| OAuth token exchange / refresh | POST | `/v1/oauth2/tokens` | `sts.cn-north-4` |
| Login-ticket poll (fallback) | GET | `/snap-manager/v1/login/ticket?ticket_id=&secret=` | `snap-access` |
| Current user identity | GET | `/snap-manager/v1/current/user` | `snap-access` |
| Caller identity (STS) | GET | `/v5/caller-identity` | `sts.cn-north-4` |
| **Chat completions** | POST | `/api/v2/chat/completions` | `snap-access` |
| Builtin model list | GET | `/v1/model/builtin` | `snap-access` |
| Thinking variants | POST | `/v1/model/thinking-variants` | `snap-access` |
| Agent-center list | GET | `/v1/agent-center/agents/useragents` | `snap-access` |
| Agent-center detail | GET | `/v1/agent-center/agents/detail` | `snap-access` |
| Welfare model config | GET | `/api/v1/gateway/config` | `opengw.developer` |
| Welfare channel claim | POST | `/api/v1/benefit/claim` | `opengw.developer` |
| Token balance | GET | `/api/v1/user/tokens/balance` | `opengw.developer` |
| Credits / package | GET | `/snap-manager/v1/statistics/plugin` | `snap-access` |
| Daily check-in campaigns | GET | `/v1/ops/delivery?channel=IDE` | `snap-access` |
| Daily check-in claim | POST | `/v1/ops/claim` | `snap-access` |
| Daily check-in confirm | POST | `/v1/ops/confirm` | `snap-access` |
| Queue ticket (read/occupy) | GET | `/api/v1/queue/status?task_id=&model=` | `snap-access` |
| Queue ticket (release) | DELETE | `/api/v1/queue/status?task_id=&model=` | `snap-access` |

Client constants (identical in PY and JS):

```json
{
  "client_id": "codearts-agent",
  "plugin_name": "snap_AIIDE",
  "plugin_version": "5.2.0",
  "redirect_path": "/oauth/callback",
  "app_id_header": "CodeAgent3.0",
  "language_header": "zh-cn"
}
```

Region: **only `cn-north-4` was verified**. PY exposes environment overrides
(`WB_CODEARTS_SNAP_HOST`, `WB_CODEARTS_SNAP_MANAGER`, `WB_CODEARTS_PORTAL_HOST`,
`WB_CODEARTS_STS_HOST`, `WB_CODEARTS_BENEFIT_HOST`) purely for experimentation; do not assume
another region works. `opengw.developer.huaweicloud.com` is a global developer gateway, not a
regional endpoint, and is shared by welfare models, welfare claim and token balance.

---

## 2. OAuth2 authorization-code + PKCE + DPoP

### 2.1 Key material and PKCE, generated **before** the browser round-trip

```
DPoP keypair : ECDSA P-256 (secp256r1), freshly generated per login attempt
PKCE verifier: base64url(64 random bytes)          -> 86 chars, no '=' padding
PKCE challenge: base64url(sha256(ascii(verifier))) -> 43 chars, no '=' padding
ticket_id    : 32 lowercase hex chars (16 random bytes)
local port   : ephemeral, bound on 127.0.0.1 (listen on port 0)
```

Notes:
* The 64-byte verifier is unusual (RFC 7636 examples use 32 bytes) but has been in use by
  both clients since day one — keep it, or at least use ≥ 43 chars of `[A-Za-z0-9-._~]`.
* PY's `pkce_pair()` and JS's `pkce()` produce byte-identical semantics; JS's `pkce()` also
  returns `method: "S256"`, but **that value is never used** — the authorize URL hardcodes
  `code_challenge_method=SHA-256` (see below). This is a deliberate, non-standard spelling
  that the portal accepts.

### 2.2 Authorize URL (exact)

```
GET https://codearts.huaweicloud.com/portal/authorize
      ?theme=2
      &locale=zh-cn
      &uri_scheme=codearts-agent
      &client_id=codearts-agent
      &port=<local ephemeral port>
      &code_challenge=<43-char S256 challenge>
      &code_challenge_method=SHA-256
      &ticket_id=<32 hex>
      &plugin-name=snap_AIIDE
      &plugin-version=5.2.0
```

Facts that trip people up:

* There is **no `state` parameter**. `ticket_id` is the state surrogate: the portal carries it
  through the login and echoes it back on the callback. (PY: `oauth_start()`;
  JS-A: `buildAuthorizeURL()`.)
* There is **no `redirect_uri` parameter**. The portal derives the redirect from `port` +
  `uri_scheme`, and the redirect target is always
  `http://127.0.0.1:<port>/oauth/callback`. The very same URI must be sent as `redirect_uri`
  in the token exchange (see §2.6) or the code is rejected.
* `code_challenge_method` must be the literal string `SHA-256`, not `S256`.
* `theme=2` and `locale=zh-cn` are cosmetic but are always present.
* Both clients open this URL in the system browser; the login must complete in a browser
  (Huawei account login, MFA/captcha are not replicable by script).

### 2.3 Local callback listener

```
bind      : 127.0.0.1, port 0 (ephemeral), plain HTTP
path      : exactly /oauth/callback   (anything else -> 404)
lifetime  : PY session TTL 600 s; JS closes the listener 300 s after start
GET  form : /oauth/callback?code=<code>
            /oauth/callback?secret=<secret>&redirect=<portal url>
            /oauth/callback?state=<…>&code=<code>
POST form : body is application/x-www-form-urlencoded carrying `code` (JS listener only;
            PY's local listener is GET-only and instead exposes
            `POST /codearts/accounts/oauth/callback` with JSON
            `{"session_id": "...", "callback_url": "<full loopback URL>"}`)
redirect  : if `redirect` is present without `code`, answer 307 Location: <redirect>
            (before the portal has finished, it bounces through the loopback again)
success   : respond 200 text/html, then hand `code` to the waiting token exchange
```

Callback parameter semantics (PY `oauth_callback_get`, JS-A `startLogin`):

* `code` — authorization code; exchange immediately.
* `secret` + `redirect` — the portal's "keep going" shape. The client must:
  1. validate `redirect` is same scheme+host+port as `https://codearts.huaweicloud.com/portal`
     (no userinfo);
  2. store `secret`, set a "ticket fallback" flag;
  3. redirect the browser (PY: `<meta http-equiv="refresh" content="0;url=…">`,
     JS: HTTP 307) — and then **poll** `/snap-manager/v1/login/ticket?ticket_id=&secret=`
     until the token document is ready.
* `state` — **the portal rewrites `ticket_id` into `state`**, observed as
  `state=<ticket_id>.pkg`. Accept both `ticket_id` and `state`; when the value contains a dot,
  also try the segment before the dot (`state.split(".")[0]`). Match **exactly** against
  pending sessions — never "guess the newest pending session"; PY documents that this would
  exchange an expired/foreign callback and muddy the error.
* `error` / `error_description` are not handled by either client — treat a callback with
  neither `code` nor `secret` as a failure and surface the raw query to the user.

Ticket poll (fallback only):

```
GET {SNAP_HOST}/snap-manager/v1/login/ticket?ticket_id=<32hex>&secret=<32hex>
Headers: plugin-name: snap_AIIDE
         plugin-version: 5.2.0
Response: same envelope as the token endpoint (§2.6)
Ready when: user_id != "" AND credentials.security_token != ""
```

### 2.4 DPoP proof JWT (RFC 9449 shape, gateway-specific reality)

One proof per token-endpoint request (exchange **and** refresh). Constructed as:

```
header (JSON, compact separators, no whitespace):
{
  "alg": "ES256",
  "typ": "dpop+jwt",
  "jwk": { "kty": "EC", "crv": "P-256", "x": "<b64url 32B>", "y": "<b64url 32B>" }
}

payload (JSON, compact separators, no whitespace):
{
  "htm": "POST",
  "htu": "https://sts.cn-north-4.myhuaweicloud.com/v1/oauth2/tokens",
  "iat": 1762740000,                    // unix seconds, integer
  "jti": "<32 lowercase hex>"           // 16 random bytes, fresh per proof
}

signing input = base64url(headerJSON) + "." + base64url(payloadJSON)
signature     = ECDSA-P256-SHA256 over ASCII(signing input)
                encoded as JOSE raw r||s (64 bytes, each 32-byte big-endian)
                with low-S normalisation (if s > n/2 then s = n - s)
proof         = signing input + "." + base64url(signature)
```

Hard requirements and traps:

* **`htu` must be the exact token-endpoint URL** (`https://sts.cn-north-4.myhuaweicloud.com/v1/oauth2/tokens`),
  no query, no trailing slash. The same DPoP key must be reused on refresh or STS answers
  `InvalidDPoPHeader`.
* **`htm` is always `POST`**, in both exchange and refresh.
* `iat` must be current time in **seconds** (a milliseconds value is rejected).
* `jti` is fresh for every proof (replay protection).
* The header carries the **public** JWK only (`kty`, `crv`, `x`, `y`). Never send `d`.
* **There is no `ath` claim.** The token endpoint does not bind the proof to an access token
  because there is no access token yet; the gateway never requires `ath` and neither client
  sends it. If you copy a generic DPoP library, make `ath` optional/absent.
* **There is no nonce dance.** Neither client ever reads a `DPoP-Nonce` response header or
  re-signs with a `nonce` claim. If the server starts sending one, a generic library would
  retry-loop — ignore the header unless you observe a rejection.
* **No JWK thumbprint is computed** anywhere (no RFC 7638 `jkt`, no `kid`). The binding is
  conveyed solely by embedding the public JWK in the header; the server associates the
  refresh token with that key. Consequence: **the private JWK must be persisted with the
  refresh token** (`d` included) or refresh becomes impossible.
* Member order inside the header/payload JSON is irrelevant (it is inside the signed blob).
  PY sorts keys (`json.dumps(..., sort_keys=True)` → `alg, jwk, typ`), JS keeps insertion
  order (`alg, typ, jwk`); both are accepted. Sign whatever bytes you emit.
* Low-S normalisation is required in practice (both clients do it explicitly).

### 2.5 What is persisted after a successful login

**PY** writes `accounts/codearts/codearts-<user_id>.json`:

```json
{
  "user_id": "<stable upstream id>",
  "user_name": "<display name>",
  "domain_id": "<account/domain id>",
  "cloud_dragon_token": "<redacted>",
  "access_key_id": "<redacted>",
  "secret_access_key": "<redacted>",
  "expiration": "2026-11-10T11:44:00Z",
  "refresh_token": "<redacted>",
  "code_verifier": "<the PKCE verifier of the login that created this record>",
  "client_id": "codearts-agent",
  "dpop_private_key": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…", "d": "<redacted>" },
  "updated_at": 1762740000,
  "proxySlot": ""
}
```

**JS-A** writes `.dsh/.codearts-accounts.json` (version 1 doc, `{version, order[], accounts{}}`):

```json
{
  "token": "<redacted>",
  "accessKeyId": "<redacted>",
  "secretAccessKey": "<redacted>",
  "refreshToken": "<redacted>",
  "dpopPrivateKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…", "d": "<redacted>" },
  "clientId": "codearts-agent",
  "expiration": "2026-11-10T11:44:00Z",
  "userId": "", "userName": "", "domainId": "",
  "label": "<display label>",
  "storedAt": 1762740000,
  "stale": false, "paused": false, "pinned": false
}
```

Store file mode `0600`, write atomically (tmp + rename). `expiration` is parsed with
`Date.parse` / `datetime.fromisoformat` after replacing a trailing `Z` — accept both
`…:00Z` and `…+00:00`.

**Account keying.** The token response's `user_id`/`user_name` are **empty strings in
practice** (measured 2026-09-30 and 2026-11-10). Therefore both clients fall back:
PY → `/v5/caller-identity`, then `/snap-manager/v1/current/user`, then the `sub` claim of the
refresh token if it is a JWT, then `"codearts-" + sha256(refresh_token)[:12]`.
JS → `fetchCallerIdentity()` (`/snap-manager/v1/current/user`), fallback chain
`userId → userName → "k"+sha256(x+"."+y)[:15] → "t"+sha256(token)[:15]`.

### 2.6 Token exchange request

```http
POST /v1/oauth2/tokens HTTP/1.1
Host: sts.cn-north-4.myhuaweicloud.com
Content-Type: application/x-www-form-urlencoded
DPoP: <proof JWT>
plugin-name: snap_AIIDE          # JS sends; PY omits — optional
plugin-version: 5.2.0            # JS sends; PY omits — optional

client_id=codearts-agent&code=<code>&code_verifier=<86-char verifier>&grant_type=authorization_code&redirect_uri=http%3A%2F%2F127.0.0.1%3A<port>%2Foauth%2Fcallback
```

Parameter names/values are exact: `grant_type=authorization_code`, `code`, `code_verifier`,
`client_id`, `redirect_uri` (the loopback URI must match the `port` sent to the portal).

### 2.7 Token response (normalised shape)

```json
{
  "user_id": "",
  "user_name": "",
  "domain_id": "",
  "refresh_token": "<redacted>",
  "credentials": {
    "access_key_id": "<redacted>",
    "secret_access_key": "<redacted>",
    "security_token": "<redacted>",
    "expiration": "2026-11-10T11:44:00Z"
  }
}
```

Both clients accept tolerances you should implement:

* `credentials` may be absent and replaced by a legacy `credential: {access, secret,
  securitytoken, expires_at}` object (PY `_normalize_token`).
* Field casing variants `AccessKeyID`, `SecretAccessKey`, `SecurityToken`, `Expiration`
  inside `credentials`; `RefreshToken` at top level (JS-A `parseToken`).
* **A response without `credentials.security_token` is an error** — PY raises
  `登录响应缺少 security_token` and dumps the body (truncated).
* There is **no `expires_in` / `token_type`** field. Lifetimes must be derived from
  `credentials.expiration` (see §3.2).

---

## 3. Token lifetimes, refresh, and failure modes

### 3.1 Refresh request

```http
POST /v1/oauth2/tokens
Content-Type: application/x-www-form-urlencoded
DPoP: <proof signed with the SAME persisted DPoP private key>

client_id=codearts-agent&grant_type=refresh_token&refresh_token=<redacted>
```

PY additionally sends `code_verifier=<stored verifier>`; JS does not. Both work — the verifier
is not required on refresh, but harmless.
**No `redirect_uri` on refresh.**

### 3.2 Lifetimes (measured, not advertised)

| Token | Lifetime | Evidence |
| --- | --- | --- |
| Access token = STS `security_token` + temp AK/SK | **fixed 2 h** from issuance (e.g. stored 09:44:01 → expiration 11:44:00), **not** extended by use | DOC 1.3.0 + README |
| Refresh token | **~30 days** | DOC 1.3.0 ("refresh token 本身有 30 天") |

Refresh scheduling policy used by the working clients:

* Refresh when `expiration - now < 30 min` (`REFRESH_SKEW_MS = 1_800_000`; PY `REFRESH_SKEW = 1800.0`).
  Older code used 5 min and users were forced to re-login after any 2 h idle period.
* Serialize refreshes per account (single-flight). A refresh token is **one-shot and rotated**
  by the server; two concurrent refreshes burn it (PY notes a real incident where the losing
  request wrote `stale` over the winning credential and the login was permanently dead).
* Keep a generation counter so a refresh that started before a re-login cannot overwrite the
  newer credential document.
* Also refresh on demand: an `invalid_iam_token`-class error at chat time triggers a
  **forced** refresh + one retry on the same account, even when `expiration` still looks far
  away (the token can be revoked/rotated early by another client).
* A background keep-alive loop (every ~20 min in JS, 15 min-ish in PY callers) is what makes
  "stays signed in for weeks" true; nothing refreshes while no requests arrive.

### 3.3 Refresh failure modes

HTTP 400 from the token endpoint with any of these bodies means **re-login required** (PY maps
them to `CodeArtsAuthError`; JS marks the credential `stale` and stops retrying):

```
invalid_grant
ExpiredRefreshToken
InvalidDPoPHeader        (wrong/re-generated DPoP key)
invalid client id
"... has been used"      (refresh token already consumed)
```

Any other failure (network, 5xx, timeout) must **not** invalidate the credential: keep it and
retry later. JS also treats a credential with `stale: true` as "do not even try to refresh,
tell the user to sign in again".

Failure of the chat request with HTTP 401/403 (no local-proxy marker) also means the
credential is dead → disable that account and ask for re-login.

---

## 4. STS / IAM temporary credentials

**There is no separate IAM/STS call to obtain AK/SK.** The OAuth token endpoint *is* the STS
exchange: `POST https://sts.cn-north-4.myhuaweicloud.com/v1/oauth2/tokens` returns, in one
response, all of:

* `credentials.access_key_id` — temporary AK
* `credentials.secret_access_key` — temporary SK
* `credentials.security_token` — the STS security token (also used as the chat `x-auth-token`)
* `credentials.expiration` — ISO-8601 UTC instant, ~2 h out
* `refresh_token` — 30-day refresh credential bound to the DPoP key

So the "how do I get AK/SK" step is: complete OAuth (or refresh) and read the envelope in
§2.7. Nothing else.

Two extra identity helpers exist and are **optional**:

```
GET {SNAP_HOST}/snap-manager/v1/current/user        (signed; see §5)
 -> { "user_id": "...", "user_name": "...", "domain_id": "..." }
    The /snap-manager prefix is mandatory: /v1/current/user answers
    404 APIG.0101 (API not published) — measured 2026-09-30.

GET {STS_HOST}/v5/caller-identity                    (signed)
 -> { "principal_id", "account_id", "principal_urn" }   (user name = urn.rsplit("/")[-1])
    Often 401 for STS *temporary* credentials; PY tries it first and falls back,
    JS never uses it. Prefer /snap-manager/v1/current/user.
```

An account with `security_token` but no AK/SK is a degraded mode: the chat endpoint rejects it
(`APIG.0301 decrypt token fail`). Never ship that state silently.

---

## 5. Request signing — Huawei Cloud `SDK-HMAC-SHA256`

Every request except the OAuth/token calls and the login-ticket poll is signed. Chat **must** be
signed: `x-auth-token` alone is rejected by APIG with `401 APIG.0301 decrypt token fail`
(measured, three header combinations tried, only the signed one returned 200).

### 5.1 Algorithm (exact, byte-level)

```
1.  X-Sdk-Date            = UTC now formatted "%Y%m%dT%H%M%SZ"   (no separators, no millis)
2.  payload_hash          = lowercase hex SHA-256 of the exact request body bytes
                            (empty body -> e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855)
3.  X-Sdk-Content-Sha256  = payload_hash            (sent as a header)
4.  X-Security-Token      = security_token          (sent as a header; part of the signature)
5.  host                  = URL authority           (signed, but usually not set manually)
6.  SignedHeaders set     = every header present at signing time, lowercased + trimmed,
                            **plus** `host`. Sorted by lowercase name; each distinct name appears
                            exactly once (never emit a duplicate name; if a header has multiple
                            values, join them with "," before signing)
7.  CanonicalHeaders      = concat over sorted headers of  "<lower-name>:<trimmed-value>\n"
8.  CanonicalURI          = percent-encode each '/'-delimited path segment (RFC3986 unreserved
                            set only), re-join with '/', and ALWAYS append a trailing '/'
                            e.g. /api/v2/chat/completions  ->  /api/v2/chat/completions/
9.  CanonicalQueryString  = if no query: "" ; else split on '&', percent-encode keys and values,
                            sort by (key, value), join with '&'. No '?'.
10. CanonicalRequest      = join("\n", [ METHOD(upper), CanonicalURI, CanonicalQueryString,
                                         CanonicalHeaders, SignedHeaders, payload_hash ])
                            NOTE: CanonicalHeaders already ends with "\n", so the joined string
                            contains a BLANK LINE between the headers block and SignedHeaders.
11. StringToSign          = join("\n", [ "SDK-HMAC-SHA256", X-Sdk-Date,
                                         hex(sha256(utf8(CanonicalRequest))) ])
12. Signature             = hex(HMAC-SHA256(key = secret_access_key, msg = utf8(StringToSign)))
13. Authorization         = "SDK-HMAC-SHA256 Access=<AK>, SignedHeaders=<a;b;c>, Signature=<hex>"
```

Worked example of the string-to-sign envelope (values elided):

```
SDK-HMAC-SHA256
20261114T033000Z
9f2c…(64 hex)
```

Authorization header (single line, exact punctuation):

```
SDK-HMAC-SHA256 Access=<redacted>, SignedHeaders=accept;app-id;content-type;host;is_confidential;x-auth-token;x-language;x-sdk-content-sha256;x-sdk-date;x-security-token;x-snap-traceid, Signature=<64 hex>
```

### 5.2 Which headers get signed, per endpoint

| Endpoint class | Headers in SignedHeaders | Appended **after** signing (not signed) |
| --- | --- | --- |
| `POST /api/v2/chat/completions` | `accept, app-id, content-type, host, is_confidential, x-auth-token, x-language, x-sdk-content-sha256, x-sdk-date, x-security-token, x-snap-traceid` (+ `maas_type` for welfare models) | `Chat-Id`, `Session-Id`, `x-ot-session-id`, `user-session-id`, `x-ot-trace-id` |
| `GET /v1/model/builtin`, `POST /v1/model/thinking-variants` | `content-type, host, x-language, agent-type, x-sdk-content-sha256, x-sdk-date, x-security-token` (+ any body headers) | — |
| `GET /v1/agent-center/*` | same as above with `agent-type` | — |
| `GET /snap-manager/v1/current/user` | `content-type, host, x-language, x-sdk-content-sha256, x-sdk-date, x-security-token` | — |
| `GET /snap-manager/v1/statistics/plugin` | PY signs **only** `content-type` (+host/date/hash/token); JS sends no `Agent-Type` at all | PY appends `Agent-Type: PromptCenter` and `X-Language: zh-cn` afterwards |
| `GET {opengw}/api/v1/gateway/config`, `POST /api/v1/benefit/claim` | `content-type, host, x-language, x-sdk-content-sha256, x-sdk-date, x-security-token` | — |
| `GET/DELETE /api/v1/queue/status` | `content-type, host, x-auth-token, x-language, x-sdk-content-sha256, x-sdk-date, x-security-token, x-snap-traceid` | — |
| `GET /v1/ops/delivery`, `POST /v1/ops/claim`, `POST /v1/ops/confirm` | `agent-type, content-type, host, x-auth-token, x-language, x-sdk-content-sha256, x-sdk-date, x-snap-traceid, x-security-token` (agent-type/language/token are set before signing in both clients) | — |

Rules of thumb that avoid the two classic failures:

* **Everything you put on the wire before signing must be in SignedHeaders**, and vice versa.
  The server recomputes over the `SignedHeaders` list you declared, so a header you listed but
  then changed (or let the HTTP stack rewrite, e.g. whitespace) breaks the signature.
* `Host` is always signed even though Node's `fetch` refuses to let you set it: compute it from
  the URL and inject it into the signing set only. The wire `Host` will match.
* PY's `X-Language`/`Agent-Type`-after-signing trick for `/snap-manager/v1/statistics/plugin`
  exists because that endpoint answered `401 verify ak sk signature fail` when those headers
  were signed. Treat it as endpoint-specific folklore: sign the minimal set there, and if you
  get `verify ak sk signature fail`, remove headers from the signed set one at a time rather
  than adding more.
* Content-Length is added by the HTTP stack and is **not** signed — that is fine; APIG only
  validates the headers you declare.

### 5.3 Signing pitfalls (all observed in real failures)

* Missing trailing `/` in CanonicalURI → `APIG.0301`/signature mismatch.
* Percent-encoding the `/` separators → mismatch.
* Encoding space as `+` instead of `%20` in the query → mismatch.
* Sorting headers case-sensitively (`X-Sdk-Date` before `content-type`) → mismatch.
* Omitting the blank line between CanonicalHeaders and SignedHeaders (the extra `\n`) → mismatch.
* Using the *raw* body string before JSON re-serialisation → mismatch (hash the exact bytes you send).
* Signing with `secret_access_key` from a *previous* refresh while sending the new
  `X-Security-Token` → mismatch.
* Reusing `X-Sdk-Date` across retries beyond ±15 min of the server clock → rejected (regenerate per attempt).

---

## 6. Chat completions

### 6.1 Endpoint

```http
POST https://snap-access.cn-north-4.myhuaweicloud.com/api/v2/chat/completions
```

Streaming is **mandatory**: both clients force `"stream": true` and ignore the client's
`stream` flag. There is no verified non-streaming path for this endpoint.

### 6.2 Headers (exact names as sent)

```http
Content-Type: application/json
Accept: text/event-stream
x-auth-token: <STS security_token>              # lowercase name in both clients
X-Security-Token: <same security_token>         # also signed
x-snap-traceid: <32 lowercase hex, fresh per request>
X-Language: zh-cn
app-id: CodeAgent3.0
is_confidential: false
maas_type: benefit                              # ONLY for welfare/benefit models
Authorization: SDK-HMAC-SHA256 Access=…, SignedHeaders=…, Signature=…   # from §5
X-Sdk-Date: <UTC>
X-Sdk-Content-Sha256: <hex>
Chat-Id: <32 hex>                               # added AFTER signing
Session-Id: <32 hex>                            # added AFTER signing
x-ot-session-id: <32 hex>                       # PY only, added AFTER signing
user-session-id: <32 hex>                       # PY only (= x-ot-session-id)
x-ot-trace-id: <32 hex>                         # PY only, added AFTER signing
```

* No `User-Agent` is set or required by either client (Python's urllib and Node's undici send
  their defaults and it works). Do not copy browser-ish UA strings from other Huawei APIs.
* `maas_type: benefit` is the **only** routing flag for welfare models and it must be present
  exactly when the model came from the welfare source (`/api/v1/gateway/config`). Getting it
  wrong in either direction is fatal: missing → `InferHub.4004.200 benefit not found`;
  adding it for a normal model → the welfare channel rejects (benefit not found / 404).
* The `Chat-Id`/`Session-Id` headers are deliberately **outside** the signature: both
  implementations add them after `signRequest` (PY likewise adds `x-ot-*` afterwards). Keep
  that order.
* `x-ot-session-id` / `user-session-id` (PY) are what make the gateway count per-account
  *conversations* rather than per-request sessions. Without them every request looks like a new
  session and the 3-slot budget is consumed by your own history. Derivation:
  `sha256("codearts-ot-session:" + user_id)[:32]`, stable per account; `x-ot-trace-id` is
  random per request. JS omits all three and relies on rotation instead.

### 6.3 Request body

Only these top-level fields are forwarded (PY allowlist; JS allowlist in parentheses when it
differs):

```
model, messages, temperature, top_p, max_tokens, max_completion_tokens (PY),
reasoning_effort, tools, tool_choice, stop, frequency_penalty, presence_penalty,
seed (PY), response_format (PY), top_k (PY), parallel_tool_calls (PY), user (JS),
stream_options (JS)
```

Everything else (including `stream`, `store`, `logprobs`, `n`, `logit_bias`) is dropped. The
gateway validates strictly and answers HTTP 400 / in-stream `InferHub.001001005.400` for
parameters it dislikes.

Injected/derived fields (PY + JS; `stream_options` is JS-only but harmless — PY gets usage
without asking for it):

```json
{
  "model": "<canonical id, case-sensitive>",
  "stream": true,
  "chat_id": "<32 lowercase hex>",
  "prompt_cache_key": "<same as chat_id>",
  "tool_stream": true,
  "stream_options": { "include_usage": true }
}
```

Full example:

```json
{
  "model": "deepseek-v4-flash-0731",
  "messages": [
    { "role": "system", "content": "You are a helpful assistant." },
    { "role": "user", "content": [
        { "type": "text", "text": "What is in this image?" },
        { "type": "image_url", "image_url": { "url": "data:image/png;base64,<redacted>" } }
    ]}
  ],
  "temperature": 0.7,
  "top_p": 0.9,
  "max_tokens": 8192,
  "reasoning_effort": "high",
  "tools": [
    { "type": "function",
      "function": { "name": "read_file",
                    "description": "Read a file",
                    "parameters": { "type": "object",
                                    "properties": { "path": { "type": "string" } },
                                    "required": ["path"] } } }
  ],
  "tool_choice": "auto",
  "stop": ["\n\n"],
  "frequency_penalty": 0,
  "presence_penalty": 0,
  "chat_id": "3f2a…(32 hex)",
  "prompt_cache_key": "3f2a…(32 hex)",
  "stream": true,
  "tool_stream": true,
  "stream_options": { "include_usage": true }
}
```

### 6.4 Normalisations applied before sending

* **Role mapping**: `developer` → `system`. The upstream rejects `developer` with
  `Message role cannot empty` (JS) / code `11128` (PY's sibling gateway). Accepted roles:
  `system`, `user`, `assistant`, `tool`.
* **Message continuity**: merge adjacent assistant `tool_calls` batches, keep `role:"tool"`
  results adjacent to the assistant message that requested them (move intruders behind the
  batch), and drop orphan call/result pairs (a failed tool call that never produced a result
  otherwise poisons every later turn). PY calls these `merge_adjacent_tool_calls`,
  `repack_tool_result_blocks`, `cleanup_orphan_tool_calls` before sending.
* **Tools**: each entry must be `{"type":"function","function":{"name","description",
  "parameters"}}`. Repair `{"name":…}` flat declarations; drop entries without a usable
  `function` object — the upstream answers `Tool function cannot empty` for a bare
  `{"type":"web_search"}`. Function names must match `^[A-Za-z0-9_-]{1,64}$`; drop, never
  rewrite, invalid names. `strict` (OpenAI-only) is dropped (JS explicit; PY's normaliser
  preserves whatever the schema allows).
* **`tool_choice` with a named function**: the upstream only accepts a string. Keep the tool
  list narrowed to that one function and send `"tool_choice": "required"`. If the named
  function is not in `tools`, drop `tool_choice`. If `tools` is empty/absent, drop `tool_choice`.
* **`stop`**: a bare string is wrapped into a one-element array.
* **`max_completion_tokens`** → `max_tokens` (the gateway only honours `max_tokens`). Prefer
  sending `max_tokens` directly.
* **Model canonicalisation** (case-sensitive upstream registry, tolerant client input):

```js
const STATIC_MODEL_MAP = {
  "snap-chat": "GLM-5.2", "glm-5.2": "GLM-5.2", "glm-5.1": "GLM-5.1", "glm-4.7": "GLM-4.7",
  "openpangu-2.0-pro": "OpenPangu-2.0-Pro", "openpangu-2.0-flash": "OpenPangu-2.0-Flash",
  "qwen3-vl-235b": "Qwen3-VL-235B",
  "qwen3.5-397b-a17b-vl": "Qwen3.5-397B-A17B-VL",
  "qwen3.6-27b-vl": "Qwen3.6-27B-VL",
  "deepseek-v4-flash": "deepseek-v4-flash-0731",
  "deepseek-v4-pro": "deepseek-v4-pro-0813",
  "glm-5.3-flash": "glm-5.3-flash"
};
// resolve against the discovered catalogue first (exact-name lookup, case-insensitive),
// then this table, then pass the string through unchanged.
```

* If the body has no `model`, PY defaults to `GLM-5.2`.

### 6.5 `chat_id` and `Session-Id`

The gateway meters **concurrent conversations per account** and recycles them slowly, so a
fresh `chat_id` per request is what triggers the "session slots full" error after a few turns.
Derive it deterministically from the conversation:

```
chat_id  = client-provided conversation_id if it is exactly 32 hex chars
         = otherwise sha256(anchor)[:32]
             PY anchor:   session_key if any, else "codearts:" + content of the first user message
             JS anchor:   role + "\0" + content of the first user message (+ "\0tools" if tools present)
         = otherwise 32 random hex (16 random bytes)      // brand-new conversation
Session-Id = sha256("codearts-session:" + chat_id)[:32]     // identical formula in both clients
```

`chat_id` must match `^[0-9a-f]{32}$` (JS is stricter: lowercase only; PY accepts A-F and sends
as received). A bad `chat_id` is reported in-stream as a parameter error.

### 6.6 Images

The gateway accepts standard OpenAI chat-completions content arrays:

```json
{ "role": "user", "content": [
  { "type": "text", "text": "describe this" },
  { "type": "image_url", "image_url": { "url": "data:image/png;base64,<redacted>", "detail": "high" } }
]}
```

* `url` may be a `data:<mime>;base64,<data>` URL **or** an `https://` URL; both are accepted.
* `detail` is optional and passed through when present.
* **Text-only content must stay a string**, not an array — both clients flatten
  `[{"type":"text","text":"…"}]` back to `"…"` and only switch to an array when at least one
  image part exists. (Some gateway deployments treat the array form differently.)
* Normalise foreign shapes into `image_url` before sending:
  * Anthropic: `{"type":"image","source":{"type":"base64","media_type":"image/png","data":"…"}}`
    → `data:image/png;base64,…`; `source.type == "url"` → `source.url`.
  * Responses API: `{"type":"input_image","image_url":"…"}`.
  * Loose: `{"type":"image","data":"…","mimeType":"image/webp"}` → data URL.
  * Text block aliases accepted: `text`, `input_text`, `output_text`, `summary_text`.
* Model capability matters: a model that the upstream does not consider multimodal answers
  in-stream `InferHub.001001020.406` "The request model is not multimodal". Vision capability
  comes from discovery (`supports_images`); PY additionally hard-codes
  `qwen3-vl-235b, qwen3.5-397b-a17b-vl, qwen3.6-27b-vl, kimi-k2.6-vl` as known-vision because
  CodeArts' builtin list omits the flag.
* Do **not** estimate image cost from base64 length; see §7.6.

### 6.7 `max_tokens` derivation and clamping

```
advertised   = catalogue max_tokens (discovered)  ||  wb-catalog maxOutputTokens  ||  65536
ceiling      = MEASURED_MAX_TOKENS[model] || 65536           // §8.5 — may be lower than advertised
max_tokens   = min(requested max_tokens, ceiling)            // clamp silently; do not error
             and, when contextWindow is known:
max_tokens   = min(max_tokens, contextWindow - estimatedPromptTokens - 2048)
```

Both clients **clamp silently**. They do not return 400 for an over-large `max_tokens`; they
send the clamped value. `max_tokens <= 0` or a boolean is a client error (PY: 400
`max_tokens must be a positive integer`).

Prompt estimation (JS, used to pre-empt "does not fit"): CJK chars ≈1 token, everything else
≈1 token per 4 chars, images by pixel area (§7.6), plus `JSON.stringify` of the non-content
message fields and of the whole `tools` array. If the remaining room for output is
`< 1024` tokens, the JS client fails the request locally with a "context does not fit" message
instead of letting the upstream answer the generic parameter error.

Reasoning effort validation (PY, verified against upstream rejection messages):

```
deepseek-v4.1-flash, deepseek-v4.1-flash-1017 : none|low|medium|high|xhigh|max
glm-5.2, glm-5.2-sft-harmony, glm-5.3         : none|minimal|low|medium|high|xhigh|max
glm-5.3-flash                                  : low|high|max        (cannot disable thinking)
rejected value: "auto"   (also: "minimal" for the DeepSeek set)
```

If a client asks for `none` on an always-thinking model, PY substitutes the model's first
accepted level instead of failing. JS instead learns the allowed set from
`POST /v1/model/thinking-variants` (§8.4) and pins unsupported levels to `null`.

PY also accepts alternative spellings from clients: `reasoning_effort`, `reasoningEffort`,
`thinking: {type:"disabled"|"enabled"}` (→ `none`|`high`), `enable_thinking: bool`.

---

## 7. Streaming response wire format

### 7.1 Framing

Plain SSE, `data:` lines only — **there are no `event:` names and no `id:` lines**:

```
data: {"..."}\n
\n
```

Both clients ignore every non-`data:` line, tolerate `\r`, and skip empty payloads. The stream
terminator appears in two equivalent forms and both must be handled:

```
data: [DONE]
data: {"text":"[DONE]","error_code":"0"}
```

The upstream also sends an opening marker `{"type":"answer", ...}` which carries no content.

### 7.2 Frame kinds (all observed)

```jsonc
// 1. start marker — ignore
{"type":"answer", ...}

// 2. cumulative full-text snapshot (REPLACE semantics)
{"text":"Hello, wor"}

// 3. true incremental delta (top-level)
{"delta":{"content":"ld"}}

// 4. OpenAI-compatible chunk (relay as-is)
{"id":"…","object":"chat.completion.chunk","created":1762740000,"model":"deepseek-v4-flash-0731",
 "choices":[{"index":0,"delta":{"content":"ld"},"finish_reason":null}]}

// 5. usage-only final chunk
{"id":"…","object":"chat.completion.chunk","created":1762740000,"model":"…",
 "choices":[],"usage":{ ...see §7.5... }}

// 6. terminal output array (some events)
{"output":[{"type":"output_text","text":"<full text>"}]}

// 7. normal end
{"text":"[DONE]","error_code":"0"}

// 8. error end (HTTP status is still 200)
{"error_code":"InferHub.001001005.400","error_msg":"The request param is invalid, Please check it"}
```

### 7.3 Converting to OpenAI deltas (reference implementation)

```
lastText = ""
onFrame(ev):
  if ev.error_code not in (0,"0",null,""):  -> emit error frame, close the stream
  if ev.choices is a non-empty array:      -> relay it verbatim (content/reasoning/tool_calls)
  if ev.delta?.content:                    -> emit {"choices":[{"delta":{"content": …},"finish_reason":null}]}
  if typeof ev.text == "string" and ev.text != "[DONE]":
        if text.startsWith(lastText) and text.length > lastText.length:
             emit delta = text.slice(lastText.length)     // prefix-append case
        // a non-prefix replacement cannot be expressed as a delta: either re-emit the whole
        // string (PY does this) or buffer-and-replace locally. Never emit a negative delta.
        lastText = text
  if ev.output is an array:                -> concatenate the output_text items, same prefix diff
  on [DONE]: mark done, emit data: [DONE], stop reading
if the stream ends without a finish_reason: emit a final {"delta":{},"finish_reason":"stop"}
if usage was captured:                      emit one chunk with choices:[] and that usage
always terminate with the literal line "data: [DONE]"
```

The "cumulative snapshot" behaviour is the single most important non-OpenAI quirk of this
gateway: a naive client that treats every `text` frame as a delta will duplicate the whole
answer.

### 7.4 Deltas for text, reasoning and tool calls

* **Text**: `choices[0].delta.content` (string).
* **Reasoning**: the OpenAI-compatible frames carry the thinking text as
  `choices[0].delta.reasoning_content` (string). Tolerate the aliases `reasoning` and
  `reasoning_text` — the bundled JS client's parser accepts exactly those three in that order.
  Reasoning arrives as ordinary deltas; there is no separate channel or envelope.
  Do not assume reasoning is present: many models emit none, and CodeArts only offers effort
  control on models that advertise it (§8.4).
* **Tool calls**: standard OpenAI streaming shape, relayed verbatim:

```json
{"choices":[{"index":0,"delta":{"tool_calls":[
  {"index":0,"id":"call_1","type":"function","function":{"name":"read_file","arguments":"{\"pa"}}
]},"finish_reason":null}]}
```
  `arguments` arrive as string fragments to be concatenated per `index`. Some events deliver a
  whole `message` object instead of `delta` (with `message.tool_calls`) — accept that too.
  `tool_stream: true` in the request is what enables streaming tool calls.
* **finish_reason**: relayed as received (`stop`, `tool_calls`, `length`, …). If the stream ends
  without one, synthesise `"stop"` so downstream OpenAI clients terminate cleanly.

### 7.5 The usage chunk — exact field names

```json
{
  "choices": [],
  "usage": {
    "prompt_tokens": 1234,
    "completion_tokens": 567,
    "total_tokens": 1801,
    "prompt_tokens_details": { "cached_tokens": 1024 },
    "completion_tokens_details": { "reasoning_tokens": 128 }
  }
}
```

Aliases seen / tolerated for cached input (read the first that exists):
`prompt_tokens_details.cached_tokens` → `cached_tokens` → `cache_tokens` →
`prompt_cache_hit_tokens`. For reasoning: `completion_tokens_details.reasoning_tokens` →
`reasoning_tokens`. Both nested values are subsets of their totals — clamp
`cached <= prompt_tokens` and `reasoning <= completion_tokens`, otherwise a UI shows >100%
cache hit. Upstream sends usage even when the client did not ask, but the JS client still sets
`stream_options.include_usage = true` to make it contractual.

### 7.6 Stream health / timeouts

* First token can take a long time on cold models; the stream can also go **silent mid-answer**
  (JS measured stalls on the free backend). Working values: JS agent idle timeout **90 s** per
  read; PY total stream timeout **600 s**. A 300 s idle timeout is too slow to recover.
* Aborting the HTTP request does **not** free the upstream session slot (§9.3).
* If the upstream body is missing (`resp.body == null`) treat it as a server error.
* Mid-stream network failure: emit whatever was produced, then the `[DONE]` line (JS does
  exactly this) — do not attempt a transparent retry once bytes have been sent.

---

## 8. Model discovery

Three independent sources, discovered **per account** and merged. Any source may fail without
killing the others; if all three fail, keep the previous catalogue (or an empty catalogue — JS
removed its seed list on purpose so "no models" is visible rather than fake).

### 8.1 Source 1 — builtin

```http
GET {SNAP_HOST}/v1/model/builtin
Content-Type: application/json
X-Language: zh-cn
Agent-Type: PromptCenter      # mandatory on this endpoint
X-Security-Token: <security_token>
Authorization: SDK-HMAC-SHA256 …     # body hash = sha256("")
```

```jsonc
{
  "count": 12,
  "builtinModels": [
    {
      "model_id": "glm-5.2",
      "model_name": "GLM-5.2",
      "model_desc": "…",
      "enable": true,
      "display_enabled": true,
      "supports_images": true,
      "context_window": 202752,        // often absent
      "max_tokens": 65536,             // often absent
      "model_category": "…",
      "credit": [                       // one row per time slot / input tier
        { "time_slot_id": "default", "ratio_display": "0.18x",
          "before_display_ratio": "0.18x" },
        { "time_slot_id": "off_peak", "ratio_display": "0.09x" }
      ]
    }
  ]
}
```

Rules: skip entries with `enable === false`; id = `model_id` then `model_name`; name =
`model_name`; **the builtin list usually omits `context_window`/`max_tokens`**, so those must be
back-filled (§8.5). Multiplier: take the `credit` row whose `time_slot_id` is `"default"` (or
`null`/absent), read `ratio_display` as `N.NNx`; ignore `off_peak` rows (discount, would
understate the normal price).

### 8.2 Source 2 — welfare / 限时福利

```http
GET {BENEFIT_HOST}/api/v1/gateway/config
Content-Type: application/json
X-Language: zh-cn
X-Security-Token: …
Authorization: …
```

```jsonc
{
  "error_code": "0000",
  "result": {
    "base_url": "…",
    "models": [
      { "model_id": "deepseek-v4-flash-0731", "model_name": "DeepSeek-V4-Flash",
        "context_window": 131072, "max_tokens": 393216,   // NOTE: advertised, not usable
        "supports_images": true, "sort": 1, "credit": [ … ] }
    ]
  }
}
```

* Any `error_code` other than `"0000"` is a source-level failure.
* **Every model from this source is `benefit: true`** and must be chatted with
  `maas_type: benefit`.
* Before (or alongside) discovery, POST the welfare channel claim, idempotent, JSON body `{}`:

```http
POST {BENEFIT_HOST}/api/v1/benefit/claim
Content-Type: application/json
X-Language: zh-cn
X-Security-Token: …

{}
```
  Success = HTTP 200 and `error_code: "0000"`; it returns a channel activation record, **it does
  not grant credits**. Without this call welfare models fail with `InferHub.4004.200 benefit not
  found`. Its 15 s timeout in JS exists because a hanging claim used to freeze every chat request.
* The `max_tokens` advertised here (393216 / 384000) is **wrong** — see §8.5.

### 8.3 Source 3 — agent-center

```http
GET {SNAP_HOST}/v1/agent-center/agents/useragents?offset=0&limit=100&is_primary_agent=true
Content-Type: application/json
X-Language: zh-cn
Agent-Type: PromptCenter      # PY; JS sends AgentCenter — both accepted
X-Security-Token: …
Authorization: …
```

```jsonc
{ "agents": [ { "agent_id": "…", "agent_name": "CodeAgent", "is_primary_agent": true,
                "show_in_ide": true, "alias": { "alias_zh_cn": "智能体", "alias_en": "…" } } ] }
```

Agent selection (must match the official client):
1. first agent with `agent_name == "CodeAgent"` **and** `alias.alias_zh_cn == "智能体"` **and**
   `show_in_ide === true`;
2. else first with `is_primary_agent === true`;
3. else the first agent in the list;
4. if none → source error "no agent found".

Then:

```http
GET {SNAP_HOST}/v1/agent-center/agents/detail?agent_id=<urlencoded>
```

```jsonc
{ "gpts": { "models": [ {
      "model_name": "GLM-5.2", "model_id": "…", "model_alias": "…",
      "supports_images": false,
      "model_parameters": { "model_id": "glm-5.2", "context_window": 202752,
                            "max_tokens": 65536, "supports_images": false,
                            "model_desc": "…", "model_category": "…" },
      "credit": [ … ]
} ] } }
```

id precedence: `model_parameters.model_id` → `model_id` → `model_alias` → `model_name`
(JS); PY prefers `model_name` → `model_id` → `model_alias` → `params.model_id`. Context/output
come from `model_parameters.*`; `supports_images` from `model_parameters.supports_images ??
model.supports_images`.

### 8.4 Optional — thinking variants

```http
POST {SNAP_HOST}/v1/model/thinking-variants
Content-Type: application/json
Agent-Type: PromptCenter      # MANDATORY: without it the call fails with
                              # "TM.00001001 请求头Agent-Type为空"
X-Security-Token: …
{"model_names":["GLM-5.2","deepseek-v4.1-flash"]}   // max 50 names
```

```jsonc
{ "variants": {
    "GLM-5.2": { "strengths": ["high","max"], "default_strength": "high" },
    "deepseek-v4-flash-0731": { "strengths": [] }
} }
```

Keys are echoed with the original casing; lookup by `lowercase(id)`. Empty `strengths` means
"no effort control" — do not offer a selector. Failure of this call must not fail discovery.

### 8.5 Merging, de-duplication, and parameter derivation

Merge rules (JS, reference; PY is a simpler "first wins per field" variant):

1. De-duplicate by **lowercase id**; keep the first-seen original casing for display but treat
   ids case-insensitively thereafter (upstream registry is case-sensitive).
2. `benefit` = logical OR across sources (a single missed flag is a guaranteed 404).
3. When two records describe the same model, prefer the richer one:
   `contextWindowKnown` > `context_window > 0` > `max_tokens > 0` > better-cased id. Keep all
   optional fields of the winner (`{...keep}`), then OR `supportsImages`.
4. Sort by lowercase id for a stable `/v1/models` order.
5. Back-fill **only existing** entries from the parameter table — the table must never inject a
   model that discovery did not return (its placeholder values would also win the "richer"
   comparison and shadow real data).

Parameter table (`FALLBACK_CODEARTS_MODELS`, both clients ship it):

| id | contextWindow | maxTokens | supportsImages | name |
| --- | --- | --- | --- | --- |
| `GLM-5.2` | 128000 | 8000 | yes | GLM-5.2 |
| `GLM-5.1` | 128000 | 8000 | no | GLM-5.1 |
| `GLM-4.7` | 128000 | 8000 | yes | GLM-4.7 |
| `OpenPangu-2.0-Pro` | 32000 | 4000 | yes | OpenPangu 2.0 Pro |
| `OpenPangu-2.0-Flash` | 32000 | 4000 | yes | OpenPangu 2.0 Flash |
| `Qwen3-VL-235B` | 128000 | 8000 | yes | Qwen3-VL-235B |
| `Qwen3.5-397B-A17B-VL` | 128000 | 8000 | yes | Qwen3.5-397B-A17B-VL |
| `Qwen3.6-27B-VL` | 128000 | 8000 | yes | Qwen3.6-27B-VL |
| `deepseek-v4-flash-0731` | 131072 | 65536 | yes | DeepSeek-V4-Flash (福利) |
| `deepseek-v4-pro-0813` | 131072 | 65536 | yes | DeepSeek-V4-Pro (福利) |
| `deepseek-v4.1-flash` | 131072 | 65536 | no | DeepSeek-V4.1-Flash |
| `deepseek-v4.1-flash-1017` | 1048576 | 65536 | yes | DeepSeek-V4.1-Flash-1017 |
| `glm-5.3-flash` | 128000 | 8000 | yes | GLM-5.3-Flash (福利) |

Final derivation applied per model:

```
contextWindow       = discovered context_window > 0 ? it : 32768 (JS) / wb-catalog maxInputTokens (PY)
contextWindowKnown  = discovered context_window > 0
maxTokens           = min( discovered max_tokens || 8000(JS)/65536(PY) , maxTokensCeilingFor(id) )
supportsImages      = discovered flag, else hard-coded known-vision list
```

### 8.6 Measured `max_tokens` caps (do not trust advertised values)

```
MAX_TOKENS_CEILING (global, unmeasured fallback) = 65536
MEASURED_MAX_TOKENS = {
  "deepseek-v4-flash-0731": 65536,
  "deepseek-v4-pro-0813":   65536,
  "deepseek-v4.1-flash":    65536,
  "glm-5.3-flash":          65536,
  "glm-5.2":                65536
}
MAX_TOKENS_FLOOR (stop healing below this) = 8192
heal step: halve, at most 3 times:  65536 -> 32768 -> 16384 -> 8192
```

Measured facts behind those numbers:

* Welfare gateway advertises **393216** (and 384000 for some models) but the chat endpoint
  rejects anything above **65536** with the in-stream error
  `InferHub.001001005.400 "The request param is invalid, Please check it"` — measured
  2026-09-30 by direct bisection.
* `GLM-5.2`: 8000 / 65536 / 131072 were all accepted on 2026-09-30; on **2026-10-10 131072 was
  rejected** (same `InferHub.001001005.400`) while 65536 still worked. The ceiling is
  server-controlled and drifts — hence the runtime halving heal, cached per model in-process.
* A too-large `max_tokens` and an over-long prompt produce the *same* error, so the client
  cannot tell them apart; it must halve and retry at most 3 times, then report the specific
  failure.
* The error is a **stream frame with HTTP 200**, not a 4xx — you can only detect it on the first
  frame (before any content is emitted), which is why healing is safe only there.

---

## 9. Errors, session slots, and rotation policy

### 9.1 Complete catalogue

HTTP column: `200*` means HTTP 200 with the error embedded in an SSE frame (first or last frame).

| Code / message | HTTP | Meaning | Correct reaction |
| --- | --- | --- | --- |
| `TM.00001041`, `并发会话数已达上限`, `concurrent session…`, `maximum number of active…` | 400, or `200*` first frame | **Per-account session slots full** (3 per account). Not a request error. | Rotate to another account. If none: wait ~52–60 s and retry (up to ~75 s total budget). Never disable the account. |
| `InferHub.ModelArts.81111.429` "The model TPM limit has been significantly exceeded." / `InferHub.ModelArts.81114.429` "Too many requests, the rate limit is 50000000 tokens per minute." (pattern `InferHub.ModelArts.\d+.429`, text `tpm limit|rate limit|too many requests`) | 429, usually `200*` | **Model-level** TPM quota. Shared across accounts. | Do **not** rotate (useless). Local backoff 3 s → 6 → 12 → 24 → 30 s cap, within the total wait budget; then return 429. |
| `InferHub.001001005.400` "The request param is invalid, Please check it" | `200*` | `max_tokens` too large **or** prompt too long (or another rejected param) | Halve `max_tokens` (65 536→32 768→16 384→8 192), retry up to 3×; remember the lower cap per model. If still failing → client 400. |
| `InferHub.001001020.406` "The request model is not multimodal" | `200*` | Model cannot read images | Remove images or switch model. Model-level, not account-level. |
| `InferHub.ModelArts.81003.401` "The model does not exist or you do not have access to it" | `200*` | Model retired or not entitled for this account | Do not rotate (identical on every account). Mark the model unavailable for the day. |
| `InferHub.4004.200` "benefit not found" | `200*` | No welfare entitlement today / welfare channel not opened | Do not rotate, do not retry blindly. Call `POST /api/v1/benefit/claim`, mark the model "welfare unavailable today", retry tomorrow. |
| `InferHub.002002009.404` "model is not registered" | `200*` | A welfare model was called **without** `maas_type: benefit` | Add the header. Retrying without it never works. |
| `invalid_iam_token`, `Incorrect IAM authentication`, `APIG.0301`, `IAM token is invalid`, `IAM token has expired`, `decrypt token fail` | `200*` first frame, or 400/401/403 | Credential rejected mid-life | Force one refresh (reuse the same DPoP key), retry the **same** account once; if it fails again, cooldown the account (~5 min) and move on. |
| `TM.00001001` "请求头Agent-Type为空" | 400 | Missing `Agent-Type` on a PromptCenter endpoint | Add `Agent-Type: PromptCenter` (model/thinking/agent-center). |
| `APIG.0101` | 404 | Endpoint not published (e.g. `/v1/current/user` without `/snap-manager`) | Fix the path. |
| `Tool function cannot empty` | 400 / `200*` | A `tools[]` entry has no usable `function` object | Repair/drop the tool entry. |
| `Message role cannot empty` | 400 / `200*` | `role` is `developer`/empty/unknown | Map `developer`→`system`; drop empty roles. |
| `signed_request_requires_resign`, `bili_resign_unavailable` | 403 | **Local** interception by a host proxy (billion-context) that cannot re-sign SDK-HMAC requests | Treat as a client-side configuration error. Do **not** disable the account (this classifies as `client`, not `session_dead`). |
| `verify ak sk signature fail` | 401 | Your signature is wrong (usually signed-header mismatch) | Fix signing; see §5.3. |
| welfare claim answer `error_code != "0000"` | 200 | Welfare channel claim rejected | Ignore (idempotent); log only. |
| `/v1/ops` answer `code: 40001` "尚未到达权益刷新时间，暂时无法领取" | 200 | Daily check-in already claimed today | Treat as "already claimed". |

Codes `11128` / `11133` / `11148` that appear in PY's sibling-gateway comments are **not**
CodeArts codes; they come from the other WorkBuddy upstream. PY reuses its message-repair
helpers for CodeArts defensively — keep the repairs, but do not key behaviour off those numbers.

### 9.2 HTTP status mapping for your own clients

Two working mappings exist; both are defensible. Pick one and document it.

PY (OpenAI-compatible surface): `BadRequest→400`, `AuthError→502`, `NotFound→409`,
`Conflict→409`, upstream 429→`429 rate_limit_error`, everything else→`502`.

JS shim: `hard_credit→402`, `soft_rate→429`, `session_dead→401`, `iam_stale→401`,
`not_found→502`, `server→502`, `client→400`.
Plus, when no account can be selected: all accounts disabled → `401` (force the user to act);
only cooling/busy accounts → `429` (the host's automatic retry can save it).

Classification function (JS, useful as-is):

```js
function classify(status, message) {
  if (isResignRefusal(message))            return "client";
  if (isIamTokenError(message))            return "iam_stale";
  if (isModelNotAccessible(message))       return "not_found";
  if (status === 401 || status === 403)    return "session_dead";
  if (status === 402)                      return "hard_credit";
  if (status === 429)                      return "soft_rate";
  if (status === 404)                      return "not_found";
  if (status >= 500)                       return "server";
  if (/not registered|benefit not found/i.test(message)) return "not_found";
  if (/tpm|并发/i.test(message))            return "soft_rate";
  return "client";
}
```

### 9.3 Per-account session-slot limit (the "wait 30 seconds" problem)

This is the highest-impact behavioural constraint in the whole protocol.

* **How many:** **3 concurrent sessions per account** (free tier). Verbatim upstream code:
  `TM.00001041`. Observed messages include `并发会话数已达上限` and the English
  `concurrent session…` / `maximum number of active…`. It comes back as **HTTP 400** on the
  POST, or as the **first SSE frame of a 200 response**.
* **How long a slot is held:** ~**52 s** measured average (JS comment; sampled per account and
  clamped to 5–120 s), documented to users as "about **1 minute**" (PY comment says the gateway
  recycles after ~60 s; README says ~1 分钟). It is **not** a constant per account — JS learns
  the median release time per account from samples.
* **Interrupting does not help:** a request aborted after 98 ms still occupies a full slot for
  the whole ~52 s. So "stop generating, then immediately ask again" is exactly when users hit
  this.
* **Local concurrency limit is separate:** each client also caps in-flight requests per account
  (`max_concurrent` 1 in PY's config, 2 in JS's pool). Hitting the local cap must not be
  confused with the upstream cap; both should end up as "rotate / retry", not "disable".
* **Consequence for `chat_id`:** because sessions are counted per conversation, reusing one
  `chat_id` per conversation (§6.5) is what keeps a long chat inside the 3-slot budget.
  `x-ot-session-id` (PY) additionally collapses requests into one count.
* **Rotation policy (JS, reference):** try `clamp(availableAccounts, 3, 6)` accounts; on
  `TM.00001041` mark the account "capped" (avoid it for its learned window, **do not cool it
  down**) and continue with the next; if every account is capped, fall back to the last one and
  retry in place, doubling the gap starting at 3 s, all under one shared **75 s** deadline
  (which must stay under the 90 s stream-idle timeout). PY: 3 attempts, `2.0 * attempt` s sleep.

### 9.4 Which failures mean "rotate to another account" vs "real failure"

| Situation | Rotate? | Rationale |
| --- | --- | --- |
| `TM.00001041` session cap | **Yes** | Per-account state, another account is idle |
| HTTP 401/403 credential dead (no local-resign marker) | **Yes**, after 1 forced refresh attempt | Account-specific |
| `invalid_iam_token` class | **Yes** (refresh first, retry same account once) | Account-specific |
| HTTP 5xx / network error / timeout | **Yes** | Likely an edge/instance issue |
| Local concurrency cap reached | **Yes** | Purely local |
| `InferHub.ModelArts.\d+.429` TPM | **No** | Quota is per model, shared by all accounts |
| `InferHub.001001005.400` param invalid | **No** | Fix the request (halve max_tokens / shrink prompt) |
| `InferHub.001001020.406` not multimodal | **No** | Model-level |
| `InferHub.ModelArts.81003.401` model inaccessible | **No** | Identical on every account |
| `InferHub.4004.200` benefit not found | **No** | Entitlement-level; wait for the campaign |
| `InferHub.002002009.404` not registered | **No** | Missing `maas_type` |
| Local resign refusal 403 | **No** | Client-side proxy misconfiguration |

---

## 10. Identity endpoint, hosts, regions, UA, retry budgets

### 10.1 Current user

```http
GET {SNAP_HOST}/snap-manager/v1/current/user
Content-Type: application/json
X-Language: zh-cn
X-Security-Token: …
Authorization: SDK-HMAC-SHA256 …       # empty-body hash
```

```json
{ "user_id": "…", "user_name": "…", "domain_id": "…" }
```

* A response without `user_id` is an error for account keying purposes; do not persist an empty
  key.
* `/v1/current/user` (no `/snap-manager`) is **404 APIG.0101** — measured; the prefix is
  mandatory and `codearts2api`'s `const.go` is wrong about it.
* Timeout: 8 s (JS) / 10 s (PY). A failure must never block login completion.

### 10.2 Hosts and regions

* `snap-access.cn-north-4.myhuaweicloud.com` — chat, model discovery, identity, credits,
  queue, check-in. Pattern `snap-access.<region>.myhuaweicloud.com`; only `cn-north-4` verified.
* `sts.cn-north-4.myhuaweicloud.com` — OAuth token exchange and refresh (this is the STS
  endpoint), plus `/v5/caller-identity`. Same region as snap-access.
* `opengw.developer.huaweicloud.com` — welfare models, welfare claim, token balance. Not
  regional.
* `codearts.huaweicloud.com/portal` — the authorize page only.
* All are HTTPS with public CAs; no pinning, no client certificates, no mTLS.
* Corporate proxies: PY pins one opener per proxy URL and a direct opener that **ignores**
  `HTTP(S)_PROXY` for accounts not bound to a slot. Whatever you do, keep the signed `Host`
  equal to the target host (a rewriting proxy must preserve it), and be aware that a proxy that
  re-signs SDK-HMAC requests is what produces the `signed_request_requires_resign` 403.

### 10.3 User-Agent

**No User-Agent is required.** Neither implementation sets one; Python's urllib and Node's
undici defaults are accepted. The client's identity is conveyed by `app-id: CodeAgent3.0`,
`is_confidential: false`, `x-auth-token`, `X-Security-Token`, `X-Language`, and on traffic to
the portal by `plugin-name: snap_AIIDE` / `plugin-version: 5.2.0`. Do not waste time forging a
browser UA; do not forget `app-id`/`is_confidential` on chat.

### 10.4 Retry / backoff expectations (values that work)

| Parameter | Value | Where |
| --- | --- | --- |
| Per-request HTTP timeout (non-stream) | 30 s | PY default |
| Stream total timeout | 600 s | PY |
| Stream idle timeout (per read) | 90 s | JS agent profile |
| Session-cap retry gap | 2 s, 4 s (PY, 3 attempts) / 3 s doubling, cap 30 s (JS) | — |
| Total rotation+queue budget | 75 s shared deadline | JS (must stay < 90 s idle timeout) |
| Queue-ticket wait | poll every 5 s, give up after 20 s | JS |
| Server-error cooldown per account | 30 s | JS |
| Soft/TPM cooldown | 429 → local wait, not account cooldown | JS |
| Error-count cooldown | 3 errors → 60 s (PY: 3 → 600 s) | PY/JS |
| Success | clears error count, cooldown **and** the capped hint | JS |
| Model-catalogue cache | 5 min config TTL, 1 h hard max, min 60 s between discoveries; empty-catalogue retry 60→120→240→300 s | PY/JS |
| Credential refresh skew | 30 min | both |
| Welfare claim timeout | 15 s | JS |
| Account-info / credits cache | 60 s (6 s TTL for status polling) | both |

Exponential backoff, jitter-free is fine here; the gateway does not send `Retry-After`.

---

## 11. Optional extras an implementer may want

These are not needed for chat, but they exist, are signed the same way, and were verified.

* **Queue ticket** (`GET`/`DELETE {SNAP}/api/v1/queue/status?task_id=<chat_id>&model=<model>`):
  with `x-auth-token` + `X-Security-Token` + `x-snap-traceid` + `X-Language`.
  ⚠ The **GET occupies a queue slot** — it is not a read-only query; always `DELETE` afterwards
  (5 s timeout) or you leave ghost tasks. Response: `{status, queue_length, queue_position,
  message}`; `status == "working"` means go, `"queue_full"` means switch model. The real chat
  request ignores the ticket.
* **Credits**: `GET {SNAP}/snap-manager/v1/statistics/plugin` →
  `{package:{package_name_cn, package_name_en, spec_code, status, is_credit_package,
  is_token_package}, start_date, end_date, metrics:[{name, package_credit_amount,
  package_credit_used, package_credit_remain, package_credit_expiring_amount}],
  model_metrics:[…]}`. The `metrics` array is keyed by `name`:
  `usageTotalPackageCredit`, `usageBasicPackageCredit`, `usageOnDemandPackageCredit`,
  `usageBonusPackageCredit`. `package.status`: `normal|closed|freeze` → `active|expired|frozen`.
  `-1` means "not applicable", not zero.
  `GET {opengw}/api/v1/user/tokens/balance` → `result.{daily_token_limit, daily_tokens_used,
  monthly_token_limit, monthly_tokens_used, total_balance, total_quota}`.
* **Daily check-in**: `GET {SNAP}/v1/ops/delivery?channel=IDE` with
  `Content-Type: application/json`, `X-Language: zh-cn`, `x-snap-traceid`, `x-auth-token`,
  `Agent-Type: PromptCenter`, `X-Security-Token`, signed.
  Response envelope `{code, message, data:{items:[{campaignId,title,type,status,claimable,
  benefitAmount,benefitUnit,extra.triggerEvent,pendingTotalAmount,expireAt}]}}`.
  **Business failures are HTTP 200 — only `code === 0` is success.**
  Claim: `POST {SNAP}/v1/ops/claim` body `{campaignId, idempotentKey:<32 hex>, channel:"IDE"}`,
  then `POST {SNAP}/v1/ops/confirm` body `{campaignId}`.
  Pick the campaign by `type == "USER_LOGIN"` (and `extra.triggerEvent == "user.login"`,
  historical ids 1/4) with `benefitUnit == "CREDIT"`; do not hard-code `campaignId` (it changes
  every season; 2026-10 it was 34). Statuses: `ELIGIBLE` + `claimable` → claim;
  `CLAIMED|CONFIRMED|CONSUMED` → already claimed; `code 40001` → already claimed today.
  Note `/PromptCenterService/v1/ops/*` returns 404 APIG.0101 — only the bare `/v1/ops/*` works.
* **Deterministic-ish behaviour of the welfare block-list** (both clients): a model that failed
  with `InferHub.4004.200` or `InferHub.ModelArts.81003.401` is remembered **per local calendar
  day** and surfaced as "unavailable today". Never auto-uncheck the user's model selection.

---

## 12. Minimal end-to-end walkthrough

```text
1. Generate P-256 keypair, PKCE verifier+challenge, ticket_id; bind 127.0.0.1:0.
2. Open  https://codearts.huaweicloud.com/portal/authorize?theme=2&locale=zh-cn
         &uri_scheme=codearts-agent&client_id=codearts-agent&port=<p>
         &code_challenge=<c>&code_challenge_method=SHA-256
         &ticket_id=<t>&plugin-name=snap_AIIDE&plugin-version=5.2.0
3. Browser logs in, portal 302s to http://127.0.0.1:<p>/oauth/callback?code=…&state=<t>.pkg
   (or ?secret=…&redirect=… → follow redirect and poll /snap-manager/v1/login/ticket).
4. POST https://sts.cn-north-4.myhuaweicloud.com/v1/oauth2/tokens
        form: client_id=codearts-agent&code=…&code_verifier=…&grant_type=authorization_code
              &redirect_uri=http%3A%2F%2F127.0.0.1%3A<p>%2Foauth%2Fcallback
        header: DPoP: <ES256 proof, htm=POST, htu=<this exact URL>>
   -> credentials{access_key_id, secret_access_key, security_token, expiration}, refresh_token
5. Persist credentials + refresh_token + full DPoP JWK (incl. d) + client_id (+ verifier).
6. GET https://snap-access.cn-north-4.myhuaweicloud.com/snap-manager/v1/current/user  (signed)
   -> user_id / user_name / domain_id  (account key)
7. Model discovery: three signed GETs (§8), merge, clamp max_tokens to measured ceiling.
8. POST https://opengw.developer.huaweicloud.com/api/v1/benefit/claim  body {}  (best effort)
9. POST https://snap-access.cn-north-4.myhuaweicloud.com/api/v2/chat/completions
   headers: Content-Type, Accept: text/event-stream, x-auth-token, X-Security-Token,
            x-snap-traceid, X-Language, app-id: CodeAgent3.0, is_confidential: false,
            [maas_type: benefit], Authorization (SDK-HMAC-SHA256), X-Sdk-Date,
            X-Sdk-Content-Sha256  → then Chat-Id, Session-Id  (after signing)
   body: OpenAI messages/tools + stream:true, chat_id, prompt_cache_key, tool_stream:true,
         stream_options.include_usage:true, max_tokens ≤ measured ceiling
10. Parse SSE `data:` frames: relay `choices`, diff cumulative `text` snapshots, map
    `delta.content` / `delta.reasoning_content` / `delta.tool_calls`, capture `usage`,
    stop on `[DONE]` / `{"text":"[DONE]"}`, surface `error_code` frames as errors.
11. On TM.00001041 → next account (or wait ~52 s). On ModelArts.*.429 → local backoff.
    On InferHub.001001005.400 → halve max_tokens, retry ≤3. On invalid_iam_token → force
    refresh once. On 401/403 → disable account, ask for re-login.
12. Refresh when expiration-now < 30 min, single-flight, same DPoP key, rotate the new
    refresh_token into the store.
```

---

## 13. Gotchas (read this twice)

1. **`code_challenge_method` is `SHA-256`, not `S256`.** RFC-compliant libraries will emit
   `S256` by default; the portal wants the long spelling. Same for the missing `state`: the
   `ticket_id` doubles as state and comes back rewritten as `state=<ticket_id>.pkg`.
2. **The redirect URI is built from a `port` query parameter**, not from `redirect_uri`. It must
   be `http://127.0.0.1:<that port>/oauth/callback` and must be repeated verbatim in the token
   exchange.
3. **Persist the DPoP private key (`d`) with the refresh token.** Refresh with a different key
   returns `InvalidDPoPHeader`. Regenerating on startup silently kills the 30-day refresh chain.
4. **There is no `ath` claim and no DPoP nonce handling.** A generic DPoP library that insists on
   `ath` will produce proofs the token endpoint rejects/ignores; one that chases `DPoP-Nonce`
   will loop.
5. **Signatures are all-or-nothing on headers.** Every header present at signing time goes into
   `SignedHeaders`, and `Host` is always included. Add `Chat-Id`, `Session-Id`, `x-ot-session-id`,
   `user-session-id`, `x-ot-trace-id` **after** signing. For `/snap-manager/v1/statistics/plugin`,
   PY deliberately appends `Agent-Type`/`X-Language` after signing (otherwise
   `401 verify ak sk signature fail`).
6. **CanonicalURI always gets a trailing slash** and the canonical request contains a blank line
   after the headers block (because `CanonicalHeaders` already ends with `\n`). Both are classic
   off-by-one bugs; both produce generic `APIG.0301`/signature failures with no hint.
7. **Chat is always streaming.** `stream` is forced true; `Accept: text/event-stream`; there is
   no verified non-stream path. A client that only understands non-streaming cannot use this
   endpoint.
8. **`x-auth-token` alone is not enough.** Chat requires both `x-auth-token` and
   `X-Security-Token` *and* the AK/SK signature. Without the signature you get
   `401 APIG.0301 decrypt token fail`.
9. **`maas_type: benefit` is load-bearing and model-scoped.** Only on models discovered from
   `/api/v1/gateway/config`; wrong in either direction fails (benefit not found / not
   registered). Track the benefit set from discovery, never from a hand-written list.
10. **`max_tokens` advertised ≠ usable.** Welfare says 393216, GLM-5.2 once accepted 131072, the
    real ceiling is **65536** and it drifts. Clamp to the measured table, and heal by halving
    on `InferHub.001001005.400` — but only on the first frame, and at most 3 times.
11. **`InferHub.001001005.400` does not say which parameter is wrong.** Max-tokens overflow and
    a too-long prompt are indistinguishable. Pre-estimate the prompt (CJK≈1, others≈1/4, images
    by area) and clamp before sending.
12. **`chat_id` is a session identity, not a request id.** Reuse one per conversation (derive
    from the first user message or the client's `conversation_id`) or you will exhaust the
    3-session budget with your own history. `Session-Id = sha256("codearts-session:"+chat_id)[:32]`.
13. **Three concurrent sessions per account, ~52–60 s release, and aborting does not release
    early.** `TM.00001041` may be HTTP 400 or the first frame of a 200 stream. Rotate accounts;
    do not cool down or disable the account — it is not broken. If you only have one account,
    queue ~52 s and retry (75 s budget max, under a 90 s idle timeout).
14. **TPM `InferHub.ModelArts.*.429` is model-scoped, not account-scoped.** Rotating accounts
    makes it worse. Back off locally and tell the user.
15. **Errors arrive inside HTTP 200 streams.** `error_code` frames (and `invalid_iam_token`,
    `benefit not found`, `not multimodal`, `model not accessible`, TPM) bypass status-code
    classification entirely. You must inspect the first frame before emitting any bytes, and
    inspect later frames for diagnostics.
16. **`text` frames are cumulative snapshots, not deltas.** Diff by prefix; never emit a
    negative/duplicated delta. A non-prefix replacement cannot be expressed as a delta.
17. **Both `data: [DONE]` and `{"text":"[DONE]","error_code":"0"}` terminate the stream.**
    Also tolerate `{"text":"done"}`.
18. **Role `developer` must be rewritten to `system`**, and `tool_choice` as an object must be
    narrowed to `"required"` with the tool list filtered — the gateway only accepts strings.
19. **Malformed tool entries kill the whole request** (`Tool function cannot empty`), and orphan
    tool-call/result pairs poison the conversation. Repair messages/tools before sending.
20. **Images must use the OpenAI `image_url` part shape** (`{"type":"image_url","image_url":{"url":
    "data:…"|"https://…"}}`); text-only content must remain a **string**. Never estimate image
    tokens from base64 length (two orders of magnitude off; use pixel area / 28×28 patch = 784 px).
21. **`Agent-Type` is mandatory on PromptCenter endpoints** (`/v1/model/*`, agent-center):
    missing → `TM.00001001`. It is accepted as either `PromptCenter` (PY) or `AgentCenter` (JS)
    on the agent-center paths.
22. **`/snap-manager` prefix is mandatory** on `current/user` and `statistics/plugin`;
    `/v1/current/user` is 404 `APIG.0101`.
23. **The token response has no `user_id`/`user_name` and no `expires_in`.** Derive identity from
    `/snap-manager/v1/current/user` and lifetime from `credentials.expiration` (~2 h fixed).
24. **Refresh tokens are single-use and rotated.** Concurrent refreshes burn the chain; guard
    with single-flight + generation checks, and never let a stale refresh write over a newer
    login.
25. **Do not treat every 400/`error_code` as fatal for the account.** Only 401/403 (real
    credential death) and repeated 5xx should disable/cooldown. A mis-classified local
    `signed_request_requires_resign` 403 permanently disables a healthy account — this happened
    in production (issue #1).
26. **No `User-Agent` needed; do not forge one.** Conversely, never drop `app-id`,
    `is_confidential` or `X-Language`; they are part of the signed header set and of the
    gateway's request validation.
27. **Never print or log token/AK/SK values** — both reference implementations deliberately
    never echo them, and error bodies may contain fragments.
28. **`x-ot-session-id` is the cheap fix for slot consumption** (PY-only, added after signing —
    not part of the signature — value `sha256("codearts-ot-session:"+user_id)[:32]`), but it is
    optional: JS gets by with rotation and one `chat_id` per conversation.
29. **Queue `/api/v1/queue/status` GET mutates state.** If you poll it, always `DELETE` it,
    including on cancel and error, or the upstream queue grows ghosts.
30. **Upstream limits drift.** Every number here carries a date in the sources. Keep the measured
    caps in a table with dates, keep runtime healing for `max_tokens`, and re-probe when models
    start failing on the first frame.

---

## Appendix A — reference data structures

### A.1 Credential record (internal form to persist)

```ts
interface CodeArtsCredential {
  token: string;              // STS security_token  <redacted>
  accessKeyId: string;        //                     <redacted>
  secretAccessKey: string;    //                     <redacted>
  refreshToken: string;       //                     <redacted>
  dpopPrivateKey: { kty: "EC"; crv: "P-256"; x: string; y: string; d: string }; // <redacted>
  clientId: "codearts-agent";
  expiration: string;         // ISO-8601 UTC
  userId: string; userName: string; domainId: string;
  label?: string; storedAt?: number;
  stale?: boolean; paused?: boolean; pinned?: boolean;
}
```

### A.2 Signer input/output contract

```ts
signRequest(req: { method: string; url: string; headers: Map<string,string> },
            body: Buffer,                                  // exact bytes to hash
            cred: { accessKeyId: string; secretAccessKey: string; securityToken: string })
  -> adds headers: X-Sdk-Date, X-Security-Token, X-Sdk-Content-Sha256, Authorization
  // host is injected into the signing set only; do not try to set it on fetch()
```

### A.3 Error classification contract

```ts
type Kind = "client" | "iam_stale" | "session_dead" | "hard_credit"
          | "soft_rate" | "not_found" | "server";
// rotate = kind in { "iam_stale", "session_dead", "server" } || message includes TM.00001041
// wait    = kind === "soft_rate" && /ModelArts\.\d+\.429|tpm|rate limit/i.test(message)
// heal    = first frame matches InferHub.001001005.400 / "The request param is invalid"
```

### A.4 `/v1/models` entry shape emitted by PY (useful when you must feed an OpenAI-style host)

```json
{
  "id": "GLM-5.2", "object": "model", "created": 1762740000,
  "owned_by": "codearts", "provider": "codearts", "name": "GLM-5.2",
  "context_window": 202752, "context_length": 202752, "max_input_tokens": 202752,
  "max_tokens": 65536, "max_output_tokens": 65536,
  "max_completion_tokens": 65536, "max_output": 65536,
  "benefit": true, "credits": "x0.18", "category": "…", "description": "…",
  "capabilities": { "vision": true, "tool_calls": true, "reasoning": true },
  "supports_vision": true, "supports_images": true, "supports_tool_calls": true,
  "vision": true, "multimodal": true,
  "abilities": { "vision": true, "functionCall": true, "function_call": true },
  "input_modalities": ["text","image"], "output_modalities": ["text"],
  "modalities": { "input": ["text","image"], "output": ["text"] },
  "architecture": { "input_modalities": ["text","image"],
                    "output_modalities": ["text"], "modality": "text+image->text" },
  "reasoning_efforts": ["none","minimal","low","medium","high","xhigh","max"],
  "supports_reasoning": true
}
```

Display-name convention in JS: `"<Name> · x0.18"` and `"<Name> · x0.00 · 福利"`; strip those
suffixes (`\s*·\s*(x\d+(\.\d+)?|(限时)?(免费|福利)(\s+x\d+(\.\d+)?)?)$`) when rendering the bare name.

---

## Appendix B — build checklist for the JS reimplementation

* [ ] `node:crypto` `generateKeyPairSync("ec", {namedCurve:"P-256"})`; export JWK (has `d`).
* [ ] `createSign("SHA256").sign({key, dsaEncoding:"ieee-p1363"})`; then manually low-S the
      32-byte `s` half (Node does not do it).
* [ ] base64url encoder without padding (Node: `toString("base64url")`).
* [ ] `crypto.createHmac("sha256", secretAccessKey).update(stringToSign).digest("hex")`.
* [ ] local HTTP server on `127.0.0.1:0` for `/oauth/callback`; handle GET query and POST body.
* [ ] `fetch` with a string URL + plain headers (never hand a `Request` object to a possibly
      replaced global `fetch` — see issue #2 in CHANGELOG; a neighbour plugin swapping `fetch`
      makes `Request` instanceof checks fail and every request dies with HTTP 0).
* [ ] SSE reader that splits on `\n` (or `\n\n` for frame boundaries), ignores non-`data:` lines,
      handles `[DONE]` in both forms.
* [ ] `AbortController` on downstream close → cancel the upstream reader (but expect the slot to
      stay occupied).
* [ ] Persist credentials atomically with mode `0600`.
* [ ] Unit-test vectors for the signature (PY ships Go-generated vectors in
      `tests/_test_codearts_crypto.py`) and for a captured SSE transcript.

---

*End of specification. Compiled from PY + JS-A + JS-U + JS-S + project docs; all secret values
redacted as `<redacted>`.*