// Contracts for the Host → gateway timeout policy (lib/timeouts.js).
//
// The bug this pins down: a six-account credit sweep takes ~22 s (the gateway
// walks accounts serially with a human-paced gap), and the Host used to wait
// only 20 s for every route — so a sweep that succeeded at 22.2 s was reported
// to the panel as "网关 20000 ms 未响应". Reads must still fail fast; actions
// that legitimately walk the account pool need a longer budget, and a
// `/v1/models` cache miss may synchronously walk the upstream catalogue.
//
// Run: node test/timeouts.mjs
import assert from 'node:assert/strict'

import {
  ACTION_TIMEOUT_MS,
  CATALOG_TIMEOUT_MS,
  READ_TIMEOUT_MS,
  gatewayTimeout,
} from '../lib/timeouts.js'

let passed = 0
function test(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}`)
    throw error
  }
}

test('reads keep the fast budget so an unreachable gateway is noticed quickly', () => {
  assert.equal(gatewayTimeout('GET', '/health'), READ_TIMEOUT_MS)
  assert.equal(gatewayTimeout('GET', '/accounts?realm=all'), READ_TIMEOUT_MS)
  assert.equal(gatewayTimeout('GET', '/usage/recent?limit=1000&page=1'), READ_TIMEOUT_MS)
  assert.equal(READ_TIMEOUT_MS, 20_000)
})

test('account-pool actions get the long budget', () => {
  for (const route of [
    '/accounts/credits',
    '/accounts/checkin',
    '/accounts/daily-chat',
    '/accounts/test',
    '/accounts/refresh',
    '/tasks/run',
    '/tasks/travel',
    '/tasks/streak-bonus',
    '/tasks/night',
    '/updates/check',
    '/updates/install',
  ]) {
    assert.equal(gatewayTimeout('POST', route), ACTION_TIMEOUT_MS, route)
  }
  assert.equal(gatewayTimeout('DELETE', '/accounts/delete'), ACTION_TIMEOUT_MS)
  // Measured 22.2 s for the six-account sweep on 2026-12-18; the budget must
  // comfortably exceed it, not sit one second above it.
  assert.ok(ACTION_TIMEOUT_MS >= 120_000)
})

test('catalogue reads and pulls get a catalogue-sized budget', () => {
  assert.equal(gatewayTimeout('GET', '/v1/models?realm=cn'), CATALOG_TIMEOUT_MS)
  assert.equal(gatewayTimeout('GET', '/v1/models'), CATALOG_TIMEOUT_MS)
  assert.equal(gatewayTimeout('GET', '/v1/media/models'), CATALOG_TIMEOUT_MS)
  assert.equal(gatewayTimeout('POST', '/catalog/refresh'), CATALOG_TIMEOUT_MS)
  // Worst case: two 10 s remote attempts, then a 30 s endpoint fallback.
  assert.ok(CATALOG_TIMEOUT_MS >= 50_000)
})

test('a query string never hides the route from the policy', () => {
  assert.equal(gatewayTimeout('GET', '/v1/models?realm=intl'), CATALOG_TIMEOUT_MS)
  assert.equal(gatewayTimeout('POST', '/catalog/refresh?realm=cn'), CATALOG_TIMEOUT_MS)
  assert.equal(gatewayTimeout('POST', '/accounts/credits?x=1'), ACTION_TIMEOUT_MS)
})

test('method case does not change the policy', () => {
  assert.equal(gatewayTimeout('get', '/accounts'), READ_TIMEOUT_MS)
  assert.equal(gatewayTimeout('post', '/accounts/credits'), ACTION_TIMEOUT_MS)
  // An unknown/missing method is treated like a read, never like a long action.
  assert.equal(gatewayTimeout(undefined, '/accounts'), READ_TIMEOUT_MS)
})

console.log(`\nALL PASS (${passed})`)
