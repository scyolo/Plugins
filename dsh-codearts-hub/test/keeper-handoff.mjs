// The renewal handoff: how the plugin's 「续期」 button reaches a keeper that owns the chain.
//
// The regression these tests exist for: `renewNow()` refused with CODEARTS_KEEPER_ACTIVE whenever
// the keeper was alive — which is always, while 保活 is on — so the button answered with an error
// banner on every single click. The handoff replaces the refusal with a request: write a note the
// keeper watches, wait for the rotation it writes, adopt it. These cases pin down each of the
// three outcomes (adopted / verdict / timeout) and the file protocol itself.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  KEEPER_PROTOCOL,
  clearKeeperRequest,
  keeperRequestPath,
  keeperSupportsRequests,
  readKeeperRequest,
  requestKeeperRenewal,
  writeKeeperRequest,
} from '../lib/keeper.js'
import { normalizeAccount } from '../lib/store.js'

let passed = 0
async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    console.error('FAIL  ' + name)
    throw error
  }
}

const HOUR = 60 * 60 * 1000
const rel = offsetMs => new Date(Date.now() + offsetMs).toISOString()

/** A throwaway DSH_HOME: the protocol is file based, so it needs a real directory. */
function tempHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codearts-handoff-'))
  return dir
}

const account = (overrides = {}) => normalizeAccount({
  key: 'u1',
  label: '主号',
  refreshToken: 'rt-1',
  securityToken: 'sts-1',
  expiration: rel(-HOUR),
  ...overrides,
})

/** A store document shaped like loadAccounts(): { accounts: { key: record } }. */
const storeDoc = record => ({ version: 2, order: record ? [record.key] : [], accounts: record ? { [record.key]: record } : {} })

await test('a written request is readable, unique and carries the account keys', () => {
  const home = tempHome()
  try {
    assert.equal(readKeeperRequest(home), undefined)
    const first = writeKeeperRequest({ home, keys: ['u1', 7, ''] })
    assert.equal(first.protocol, KEEPER_PROTOCOL)
    assert.equal(first.keys.length, 2)
    assert.ok(fs.existsSync(keeperRequestPath(home)))
    const seen = readKeeperRequest(home)
    assert.equal(seen.id, first.id)
    assert.deepEqual(seen.keys, ['u1', '7'])
    // Two clicks must be two requests, otherwise the keeper would ignore the second one.
    const second = writeKeeperRequest({ home, keys: ['u1'] })
    assert.notEqual(second.id, first.id)
    clearKeeperRequest(home)
    assert.equal(readKeeperRequest(home), undefined)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

await test('a keeper from an older build is recognised as unable to take a request', () => {
  assert.equal(keeperSupportsRequests({ protocol: KEEPER_PROTOCOL }), true)
  assert.equal(keeperSupportsRequests({ protocol: KEEPER_PROTOCOL + 1 }), true)
  assert.equal(keeperSupportsRequests({ version: '0.3.2' }), false)
  assert.equal(keeperSupportsRequests({ protocol: 1 }), false)
  assert.equal(keeperSupportsRequests(undefined), false)
})

await test('the request is written even when nobody answers it', async () => {
  const home = tempHome()
  try {
    const outcome = await requestKeeperRenewal(account(), {
      home,
      timeoutMs: 5,
      pollMs: 1,
      wait: async () => {},
      reload: () => storeDoc(account()),
    })
    assert.equal(outcome.ok, false)
    assert.equal(outcome.reason, 'timeout')
    // A keeper started a second later still finds the note and renews early — nothing is lost.
    assert.equal(readKeeperRequest(home).id, outcome.request.id)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

await test('a rotation another writer left on disk is adopted', async () => {
  const home = tempHome()
  try {
    const before = account()
    const rotated = normalizeAccount({
      ...before,
      securityToken: 'sts-2',
      token: 'sts-2',
      refreshToken: 'rt-2',
      expiration: rel(2 * HOUR),
      lastRenewBy: 'keeper',
    })
    const outcome = await requestKeeperRenewal(before, {
      home,
      timeoutMs: 2000,
      pollMs: 1,
      wait: async () => {},
      reload: () => storeDoc(rotated),
    })
    assert.equal(outcome.ok, true)
    assert.equal(outcome.adopted, true)
    assert.equal(outcome.account.securityToken, 'sts-2')
    assert.equal(outcome.account.refreshToken, 'rt-2')
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

await test('a keeper verdict is reported instead of waited out', async () => {
  const home = tempHome()
  try {
    const before = account()
    const rejected = normalizeAccount({
      ...before,
      needsLoginAt: new Date().toISOString(),
      lastRenewError: 'token endpoint 400: invalid refresh token',
    })
    const started = Date.now()
    const outcome = await requestKeeperRenewal(before, {
      home,
      timeoutMs: 30_000,
      pollMs: 1,
      wait: async () => {},
      reload: () => storeDoc(rejected),
    })
    assert.equal(outcome.ok, false)
    assert.equal(outcome.reason, 'verdict')
    assert.equal(outcome.settled.needsLoginAt !== null, true)
    // The point of the verdict branch: no waiting for a timeout that cannot help.
    assert.ok(Date.now() - started < 5000, 'a recorded verdict must short-circuit the wait')
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

await test('an unchanged record is still a timeout, not a verdict', async () => {
  const home = tempHome()
  try {
    const before = account()
    const outcome = await requestKeeperRenewal(before, {
      home,
      timeoutMs: 5,
      pollMs: 1,
      wait: async () => {},
      reload: () => storeDoc(before),
    })
    assert.equal(outcome.reason, 'timeout')
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

console.log(`\nALL PASS (${passed})`)
