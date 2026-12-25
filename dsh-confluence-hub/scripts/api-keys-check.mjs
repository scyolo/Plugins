// Guard for 模型调用 Key 管理 and the 添加 API Key 账号 flow.
//
// Two classes of bug are worth pinning here, because both are silent:
//
//   1. **The upsert contract.** `/settings/save` takes `api_keys` plus an optional
//      `deleted_api_key_ids`. With the delete list it upserts; without it the list
//      is authoritative and anything missing is retired. A panel that deletes by
//      omission wipes keys whenever its row set is stale (a second tab, a save that
//      raced the reload). So: every existing row must be echoed, and deletion must
//      go through `deleted_api_key_ids`.
//
//   2. **The `key` field name.** The gateway reads `key` (or `accessToken`). The
//      first version of the 添加 API Key button sent `apiKey`, so every attempt
//      failed with "key is required" and the feature looked unimplemented.
//
// Run: node scripts/api-keys-check.mjs   (needs the gateway)
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const keysSource = fs.readFileSync(path.join(root, 'src', 'client', '07b-keys.js'), 'utf8')
const accountsSource = fs.readFileSync(path.join(root, 'src', 'client', '05-accounts.js'), 'utf8')
const settingsSource = fs.readFileSync(path.join(root, 'src', 'client', '07-settings-logs.js'), 'utf8')

const problems = []
const check = (ok, message) => { if (!ok) problems.push(message) }

// ---- 1. static: the card is wired in and the contract is present ----------
check(/function ApiKeysCard\(/.test(keysSource),
  '07b-keys.js: ApiKeysCard is missing')
check(/h\(ApiKeysCard,/.test(settingsSource),
  '07-settings-logs.js: the settings page must render ApiKeysCard')
// The old read-only note must not come back — it told the user to go elsewhere.
check(!/API Key 的增删改在网关原看板/.test(settingsSource),
  '07-settings-logs.js: the "go edit it in the gateway dashboard" note is back; keys are editable here now')

check(/deleted_api_key_ids/.test(keysSource),
  '07b-keys.js: deletion must go through deleted_api_key_ids (upsert), never by omission')
check(/key: ''/.test(keysSource),
  '07b-keys.js: an existing row must send an empty key so the gateway keeps the stored secret')
check(/'intl'/.test(keysSource) && /'cn'/.test(keysSource),
  '07b-keys.js: the realm picker must offer both 国际版 and 国内版')

// The dialog must keep its footer on screen and show its errors inside itself.
// Both bugs made 保存 look dead: the button sat a full screen below the whitelists
// (the whole dialog was one scroll box), and the "新 Key 必须填写密钥内容" notice
// was rendered on the settings page, behind the modal backdrop.
check(/wbx-modal--keys/.test(keysSource),
  '07b-keys.js: the key dialog needs its own pinned-footer layout (wbx-modal--keys)')
{
  const bodyAt = keysSource.indexOf("className: 'wbx-keys-body'")
  const footAt = keysSource.indexOf("className: 'wbx-keys-foot'")
  check(bodyAt >= 0 && footAt > bodyAt,
    '07b-keys.js: the scrolling body must come before the pinned footer')
}
check(/formError \? h\(Notice/.test(keysSource),
  '07b-keys.js: save errors must render inside the dialog (formError), not only on the page behind the backdrop')
check(/setFormError\('新 Key 必须填写密钥内容'\)/.test(keysSource),
  '07b-keys.js: the empty-key validation must set the in-dialog error')
check(/optionsGeneration/.test(keysSource) && /generation !== optionsGeneration\.current/.test(keysSource),
  '07b-keys.js: an obsolete catalogue request must not overwrite a newer realm')
check(/optionsError \? h\(Notice/.test(keysSource),
  '07b-keys.js: catalogue failures must be visible, not disguised as an empty allow-list')
check(/ref: dialogRef/.test(keysSource) && /onKeyDown: handleDialogKey/.test(keysSource)
  && /inputRef: nameInputRef/.test(keysSource) && /returnFocusRef/.test(keysSource),
  '07b-keys.js: focus must enter, stay inside and return from the dialog')
check(/已保存，但列表刷新失败/.test(keysSource),
  '07b-keys.js: a failed post-save refresh must not be reported as a failed save')

// The account dialog: right field name, and it explains the CN-only rule.
check(/\/accounts\/add-api-key/.test(accountsSource),
  '05-accounts.js: the add-api-key call is missing')
check(!/body: v => \(\{ apiKey: v \}\)/.test(accountsSource),
  '05-accounts.js: sending `apiKey` again — the gateway reads `key` and answers "key is required"')
check(/key: trimmed/.test(accountsSource),
  '05-accounts.js: the add-api-key body must send `key`')
check(/function AddApiKeyAccountDialog\(/.test(accountsSource),
  '05-accounts.js: AddApiKeyAccountDialog is missing')
check(/ck_\|pt_|ck_\/pt_/.test(accountsSource),
  '05-accounts.js: the dialog must state the ck_/pt_ prefix rule')

// ---- 2. unit: the payload builder ----------------------------------------
// Slice out the pure helpers (no JSX) and run them with the same shims the client
// uses. Anchors are line-ending agnostic — a CRLF checkout must not break this.
const findBlockStart = (text, phrase) => {
  const at = text.indexOf(phrase)
  if (at < 0) return -1
  const opener = text.lastIndexOf('/**', at)
  return opener < 0 ? at : opener
}
const start = keysSource.indexOf('const KEY_REALM_OPTIONS')
const end = findBlockStart(keysSource, 'A scrollable checkbox grid')
if (start < 0 || end < 0 || end <= start) {
  console.log('API KEYS CHECK FAILED — could not locate the payload helpers in 07b-keys.js')
  process.exit(1)
}
const helperSource = keysSource.slice(start, end)
const str = v => (v === null || v === undefined ? '' : String(v))
const arr = v => (Array.isArray(v) ? v : [])
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const num = v => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
let helpers
try {
  // eslint-disable-next-line no-new-func
  helpers = new Function('str', 'arr', 'obj', 'num', `${helperSource}; return { keysPayload, keyDraftFrom, newKeyDraft, keyRealmLabel, KEY_REALM_OPTIONS };`)(str, arr, obj, num)
} catch (error) {
  console.log(`API KEYS CHECK FAILED — payload helpers do not evaluate: ${error.message}`)
  process.exit(1)
}

const rows = [
  { id: 'aaa', name: 'DSH-国内', realm: 'cn', models: ['m1', 'm2'], accounts: ['u1'], concurrency_limit: 3, daily_token_limit: 7, enabled: true, masked: 'aaaa****1111' },
  { id: 'bbb', name: 'DSH-国际版', realm: 'intl', models: ['m3'], accounts: [], concurrency_limit: 0, daily_token_limit: 0, enabled: false, masked: 'bbbb****2222' },
]

const echoed = helpers.keysPayload(rows, null)
check(echoed.length === 2, 'keysPayload must echo every existing row')
check(echoed.every(row => row.key === ''),
  'every existing row must carry an empty key (blank means "keep the stored secret")')
check(echoed[0].models.length === 2 && echoed[0].accounts.length === 1,
  'an untouched row must keep its model and account whitelists')
check(echoed[1].enabled === false, 'an untouched row must keep its disabled state')
check(echoed[0].realm === 'cn' && echoed[1].realm === 'intl',
  'an untouched row must keep its realm binding')

// Editing one row must not disturb the other.
const draft = Object.assign(helpers.keyDraftFrom(rows[1]), { name: '改名', realm: 'cn', enabled: true, models: ['m9'] })
const edited = helpers.keysPayload(rows, draft)
check(edited.length === 2, 'editing must not add or drop rows')
check(edited[1].name === '改名' && edited[1].realm === 'cn' && edited[1].models[0] === 'm9',
  'the edited row must take the draft values')
check(edited[1].key === '', 'editing must never resend a secret it does not have')
check(edited[0].name === 'DSH-国内' && edited[0].models.length === 2,
  'editing one row must leave the others untouched')

// A new row is the only one that carries a plaintext secret.
const added = helpers.keysPayload(rows, { id: '', name: '新', realm: 'intl', key: 'sk-x', models: [], accounts: [], concurrency_limit: 0, daily_token_limit: 0, enabled: true, isNew: true })
check(added.length === 3, 'a new row must be appended')
check(added[2].id === '' && added[2].key === 'sk-x',
  'a new row must have an empty id and carry the plaintext secret')
check(added.slice(0, 2).every(row => row.key === ''),
  'adding a row must not resend the existing secrets')

check(helpers.keyRealmLabel('intl') === '国际版' && helpers.keyRealmLabel('cn') === '国内版'
  && helpers.keyRealmLabel('') === '通用',
  'realm labels must read 国际版 / 国内版 / 通用')
const realmValues = helpers.KEY_REALM_OPTIONS.map(option => option.value)
check(realmValues.includes('intl') && realmValues.includes('cn') && realmValues.includes(''),
  'the realm picker must offer intl, cn and 通用')

// ---- 3. live: the gateway really accepts this shape ----------------------
const dshHome = process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh')
let config = {}
try {
  config = JSON.parse(fs.readFileSync(path.join(dshHome, 'workbuddy-hub', 'config.json'), 'utf8'))
} catch { /* reported below */ }
if (!config.panelPassword) {
  console.log('SKIP: no saved gateway panel password; the live half needs it')
  console.log(problems.length === 0 ? '\nAPI KEYS OK (static + unit only)' : '')
  process.exit(problems.length === 0 ? 0 : 1)
}

const base = new URL(config.baseUrl || 'http://127.0.0.1:8788')
function request(method, pathname, payload, token) {
  return new Promise((resolve, reject) => {
    const text = payload === undefined ? undefined : JSON.stringify(payload)
    const headers = { Accept: 'application/json' }
    if (token) headers['X-Panel-Token'] = token
    if (text !== undefined) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = Buffer.byteLength(text)
    }
    const req = http.request({ host: base.hostname, port: base.port || 80, path: pathname, method, headers, timeout: 25000 }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        let json = null
        try { json = JSON.parse(raw) } catch { json = null }
        resolve({ status: res.statusCode, json })
      })
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
    if (text !== undefined) req.write(text)
    req.end()
  })
}

let login
try {
  login = await request('POST', '/panel/login', { password: config.panelPassword })
} catch (error) {
  console.log(`SKIP: gateway unreachable (${error.message})`)
  process.exit(problems.length === 0 ? 0 : 1)
}
if (!login.json || !login.json.token) {
  console.log('SKIP: gateway rejected the saved panel password')
  process.exit(problems.length === 0 ? 0 : 1)
}
const token = login.json.token

const settings = await request('GET', '/settings', undefined, token)
const liveKeys = (settings.json && Array.isArray(settings.json.api_keys)) ? settings.json.api_keys : []
console.log(`  live api keys: ${liveKeys.length}`)
for (const key of liveKeys) {
  // Every row must carry what the payload builder echoes back.
  for (const field of ['id', 'name', 'realm', 'enabled']) {
    if (!(field in key)) problems.push(`gateway row ${key.id || '(no id)'} is missing '${field}'`)
  }
  if (key.realm && !['intl', 'cn', 'codearts', ''].includes(String(key.realm))) {
    problems.push(`gateway row ${key.id} has an unexpected realm '${key.realm}'`)
  }
  if (!key.masked && key.enabled !== false) {
    problems.push(`gateway row ${key.id} is enabled but exposes no masked value`)
  }
}

// The prefix rule the dialog enforces must match the gateway's own test: a value
// without ck_/pt_ is rejected before any network probe.
const probe = await request('POST', '/accounts/add-api-key', { key: 'not-a-static-key' }, token)
const rejected = probe.status === 400
console.log(`  add-api-key rejects a non-ck_ key: ${rejected ? 'yes' : 'NO'}`)
if (!rejected) problems.push('the gateway accepted a key without the ck_/pt_ prefix; the dialog rule is out of date')

if (problems.length === 0) {
  console.log('\nAPI KEYS OK — 增删改走 upsert 契约，版本绑定可编辑，账号入口用对字段名')
  process.exit(0)
}
console.log(`\nAPI KEYS CHECK FAILED — ${problems.length} problem(s):`)
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)
