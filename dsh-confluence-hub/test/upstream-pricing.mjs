// Contracts for upstream pricing truth (lib/upstream-pricing.js).
//
// Three things must hold, because the gateway gets all three wrong today:
//   1. a running promotion replaces the list price — 「Free now」 means 0, and the
//      promotion's window decides whether it is live;
//   2. a paid `preferred` model must never lead a free-first order (that is the
//      exact bug: Flash was first and got aliased to the paid build);
//   3. free/paid siblings come from the upstream's own declaration, not from
//      guessing at name suffixes.
//
// Run: node test/upstream-pricing.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  backendRelease,
  catalogArchivePath,
  collectModelEntries,
  effectiveCredits,
  effectiveOutboundModel,
  freeFirstOrder,
  intlAliasEnabled,
  normalizePromotion,
  readCatalogArchive,
  readPromotions,
  readTierPairs,
  responseModelEvidence,
  readUpstreamTruth,
} from '../lib/upstream-pricing.js'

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

const NOW = new Date('2026-12-02T00:00:00+08:00')

/** A body shaped like the upstream `/v3/config` answer. */
function body(overrides = {}) {
  return {
    models: [
      { id: 'deepseek-v4.1-flash', name: 'Deepseek-V4.1-Flash', descriptionZh: '已更新至 V4.1-Flash-1017最新版', credits: 'x0.00' },
      { id: 'deepseek-v4.1-flash-sg', name: 'Deepseek-V4.1-Flash', credits: 'x0.11' },
      { id: 'hy4flash-free', name: 'Hy4 flash', credits: 'x0.00' },
      { id: 'glm-5.3', name: 'GLM-5.3', credits: 'x0.69' },
    ],
    modelPromotions: [
      {
        id: 'deepseek-v4.1-flash-free-now',
        enabled: true,
        kind: 'discount',
        modelIds: ['deepseek-v4.1-flash'],
        discount: { factor: 0, discountedCredits: '0x', displayMode: 'replace' },
        badge: { label: 'Free now', color: '#FF0000' },
        schedule: { validFrom: '2026-12-01T00:00:00+08:00', validUntil: '2026-12-15T00:00:00+08:00' },
      },
    ],
    productFeaturesConfig: {
      ModelRateLimitCap: {
        lines: [{ displayName: 'Deepseek-V4.1-Flash', freeId: 'deepseek-v4.1-flash', paidId: 'deepseek-v4.1-flash-sg', allowPaidSwitch: true }],
      },
    },
    ...overrides,
  }
}

// ---- promotions ------------------------------------------------------------
test('a promotion inside its window is active and replaces the price', () => {
  const promotions = readPromotions(body(), NOW)
  assert.equal(promotions.length, 1)
  assert.equal(promotions[0].active, true)
  assert.equal(promotions[0].label, 'Free now')
  const real = effectiveCredits('deepseek-v4.1-flash', 'x0.11', promotions, NOW)
  // factor 0 → free, and it says the promotion is why.
  assert.equal(real.value, 0)
  assert.equal(real.credits, 'x0.00')
  assert.equal(real.source, 'promotion')
  assert.equal(real.listValue, 0.11, 'the list price is preserved, not lost')
})

test('a promotion outside its window does not apply', () => {
  const later = new Date('2026-12-20T00:00:00+08:00')
  const promotions = readPromotions(body(), later)
  assert.equal(promotions[0].active, false)
  assert.equal(promotions[0].expired, true)
  const real = effectiveCredits('deepseek-v4.1-flash', 'x0.11', promotions, later)
  assert.equal(real.value, 0.11)
  assert.equal(real.source, 'list')
})

test('an upcoming promotion is not applied yet', () => {
  const before = new Date('2026-11-20T00:00:00+08:00')
  const promotions = readPromotions(body(), before)
  assert.equal(promotions[0].active, false)
  assert.equal(promotions[0].upcoming, true)
  assert.equal(effectiveCredits('deepseek-v4.1-flash', 'x0.11', promotions, before).value, 0.11)
})

test('a disabled promotion is ignored', () => {
  const disabled = body({
    modelPromotions: [{ ...body().modelPromotions[0], enabled: false }],
  })
  assert.equal(readPromotions(disabled, NOW).length, 0)
})

test('a partial factor halves the price rather than zeroing it', () => {
  const promo = normalizePromotion({
    id: 'half', enabled: true, modelIds: ['glm-5.3'], discount: { factor: 0.5 },
  }, NOW)
  const real = effectiveCredits('glm-5.3', 'x0.69', [promo], NOW)
  // Rounded to the two decimals the panel shows: 0.69 × 0.5 is 0.34499999… in
  // binary floating point, which must display as 0.35, not 0.34.
  assert.equal(real.value, 0.35)
  assert.equal(real.credits, 'x0.35')
})

test('a promotion only touches the models it names', () => {
  const promotions = readPromotions(body(), NOW)
  assert.equal(effectiveCredits('glm-5.3', 'x0.69', promotions, NOW).value, 0.69)
})

// ---- tier pairs ------------------------------------------------------------
test('free and paid siblings come from the upstream declaration', () => {
  const pairs = readTierPairs(body())
  assert.equal(pairs.length, 1)
  assert.deepEqual(pairs[0], {
    displayName: 'Deepseek-V4.1-Flash',
    freeId: 'deepseek-v4.1-flash',
    paidId: 'deepseek-v4.1-flash-sg',
    allowPaidSwitch: true,
  })
})

// ---- free-first ordering ---------------------------------------------------
const PRICES = {
  'deepseek-v4.1-flash': { value: 0 },
  'hy4flash-free': { value: 0 },
  'deepseek-v4.1-flash-sg': { value: 0.11 },
  'glm-5.3': { value: 0.69 },
}

test('1214 is a dated backend release, not a replacement WorkBuddy model id', () => {
  assert.equal(backendRelease({ id: 'deepseek-v4.1-flash', descriptionZh: '已更新至 V4.1-Flash-1214最新版' }), '1214')
  assert.equal(backendRelease({ id: 'deepseek-v4.1-flash', descriptionZh: '已更新至 V4.1-Flash-1017最新版' }), '1017')
  assert.equal(backendRelease({ id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash' }), '')
})

test('a real response fingerprint wins over stale catalogue text', () => {
  const evidence = responseModelEvidence({ model: 'deepseek-v4.1-flash-1214', system_fingerprint: 'DeepSeek-V4.1-Flash-1214' })
  assert.deepEqual(evidence, {
    status: 'fingerprint', release: '1214', field: 'x-system-fingerprint', value: 'DeepSeek-V4.1-Flash-1214',
  })
})

test('logical ids and 384K limits are not a model fingerprint', () => {
  assert.equal(responseModelEvidence({ model: 'deepseek-v4.1-flash', max_output_tokens: 393216 }).status, 'unavailable')
  assert.equal(responseModelEvidence({ model: 'deepseek-v4.1-flash', maxOutputTokens: 393216 }).release, '')
  assert.equal(responseModelEvidence({ model: 'deepseek-v4.1-flash' }, { 'X-Model-Version': 'DeepSeek-V4.1-Flash-1214' }).release, '1214')
})

test('an expired free promotion does not revoke an explicit zero catalogue price', () => {
  const later = new Date('2026-12-15T09:53:00+08:00')
  const promotions = readPromotions(body(), later)
  assert.equal(promotions[0].expired, true)
  const real = effectiveCredits('deepseek-v4.1-flash', 'x0.00', promotions, later)
  assert.equal(real.value, 0)
  assert.equal(real.source, 'list')
})

test('a PAID preferred model is demoted behind the free block', () => {
  // This is the bug: Flash led the list and the alias turned it into the paid build.
  const ranked = freeFirstOrder(
    ['deepseek-v4.1-flash-sg', 'hy4flash-free', 'glm-5.3'],
    PRICES,
    'deepseek-v4.1-flash-sg',
  )
  assert.deepEqual(ranked.order, ['hy4flash-free', 'deepseek-v4.1-flash-sg', 'glm-5.3'])
  assert.equal(ranked.leadDemoted, true)
  assert.equal(ranked.free.length, 1)
})

test('a FREE preferred model still leads', () => {
  const ranked = freeFirstOrder(
    ['hy4flash-free', 'deepseek-v4.1-flash', 'glm-5.3'],
    PRICES,
    'deepseek-v4.1-flash',
  )
  assert.deepEqual(ranked.order, ['deepseek-v4.1-flash', 'hy4flash-free', 'glm-5.3'])
  assert.equal(ranked.leadDemoted, false)
})

test('paid models survive as fallbacks, in their original relative order', () => {
  const ranked = freeFirstOrder(
    ['glm-5.3', 'hy4flash-free', 'deepseek-v4.1-flash-sg'],
    PRICES,
    '',
  )
  assert.deepEqual(ranked.order, ['hy4flash-free', 'glm-5.3', 'deepseek-v4.1-flash-sg'])
  assert.equal(ranked.hasPaidFallback, true)
})

test('duplicates are collapsed and unknown prices count as paid', () => {
  const ranked = freeFirstOrder(
    ['hy4flash-free', 'hy4flash-free', 'mystery'],
    { 'hy4flash-free': { value: 0 } },
    '',
  )
  assert.deepEqual(ranked.order, ['hy4flash-free', 'mystery'])
})

// ---- the intl alias decides what is really free ----------------------------
test('the outbound alias maps flash to its paid -sg sibling', () => {
  assert.equal(effectiveOutboundModel('deepseek-v4.1-flash', 'intl'), 'deepseek-v4.1-flash-sg')
  assert.equal(effectiveOutboundModel('deepseek-v4.1-flash', 'cn'), 'deepseek-v4.1-flash')
  assert.equal(effectiveOutboundModel('glm-5.3', 'intl'), 'glm-5.3')
})

test('WB_INTL_MODEL_ALIAS=0 turns the alias off', () => {
  const off = { WB_INTL_MODEL_ALIAS: '0' }
  assert.equal(intlAliasEnabled(off), false)
  assert.equal(effectiveOutboundModel('deepseek-v4.1-flash', 'intl', off), 'deepseek-v4.1-flash')
  assert.equal(intlAliasEnabled({}), true)
  assert.equal(intlAliasEnabled({ WB_INTL_MODEL_ALIAS: 'off' }), false)
})

test('the live intl base id bypasses the paid alias fallback', () => {
  const live = ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-sg']
  assert.equal(effectiveOutboundModel('deepseek-v4.1-flash', 'intl', {}, live), 'deepseek-v4.1-flash')
  assert.equal(effectiveOutboundModel('deepseek-v4.1-flash', 'intl', {}, []), 'deepseek-v4.1-flash-sg')
  assert.equal(effectiveOutboundModel('deepseek-v4.1-flash', 'intl', { WB_INTL_MODEL_ALIAS: 'force' }, live), 'deepseek-v4.1-flash-sg')
  const ranked = freeFirstOrder(
    ['deepseek-v4.1-flash', 'hy4flash-free'], PRICES, 'deepseek-v4.1-flash', 'intl', {}, live,
  )
  assert.equal(ranked.leadDemoted, false)
  assert.equal(ranked.free[0], 'deepseek-v4.1-flash')
  assert.deepEqual(ranked.aliased, {})
})

test('a paid Flash is demoted without being blamed on an alias', () => {
  const prices = {
    'deepseek-v4.1-flash': { value: 0.11 },
    'hy4flash-free': { value: 0 },
  }
  const ranked = freeFirstOrder(
    ['deepseek-v4.1-flash', 'hy4flash-free'], prices, 'deepseek-v4.1-flash', 'cn',
  )
  assert.equal(ranked.leadDemoted, true)
  assert.equal(ranked.demotionReason, 'paid')
})

test('a model that is free on paper but aliased to paid counts as PAID', () => {
  // This is the real bug: flash lists at 0 (promotion) but the gateway sends -sg.
  const prices = {
    'deepseek-v4.1-flash': { value: 0, source: 'promotion' },
    'deepseek-v4.1-flash-sg': { value: 0.11, source: 'list' },
    'hy4flash-free': { value: 0, source: 'promotion' },
  }
  const ranked = freeFirstOrder(
    ['deepseek-v4.1-flash', 'hy4flash-free'],
    prices,
    'deepseek-v4.1-flash',
    'intl',
  )
  // flash must NOT be in the free block, and must not lead.
  assert.deepEqual(ranked.free, ['hy4flash-free'])
  assert.deepEqual(ranked.paid, ['deepseek-v4.1-flash'])
  assert.deepEqual(ranked.order, ['hy4flash-free', 'deepseek-v4.1-flash'])
  assert.equal(ranked.leadDemoted, true, 'a lead model that leaves as -sg is demoted')
  assert.deepEqual(ranked.aliased, { 'deepseek-v4.1-flash': 'deepseek-v4.1-flash-sg' })
})

test('with the alias off, flash is genuinely free and leads', () => {
  const prices = {
    'deepseek-v4.1-flash': { value: 0 },
    'hy4flash-free': { value: 0 },
  }
  const ranked = freeFirstOrder(
    ['hy4flash-free', 'deepseek-v4.1-flash'],
    prices,
    'deepseek-v4.1-flash',
    'intl',
    { WB_INTL_MODEL_ALIAS: '0' },
  )
  assert.deepEqual(ranked.free, ['deepseek-v4.1-flash', 'hy4flash-free'])
  assert.equal(ranked.leadDemoted, false)
  assert.deepEqual(ranked.aliased, {})
})

test('flash leads, other free models fall in behind it as fallback', () => {
  // The requested shape: Flash first, remaining free models only as backstops,
  // paid models last. Nothing is dropped.
  const prices = {
    'deepseek-v4.1-flash': { value: 0 },
    'hy4flash-free': { value: 0 },
    'quick-answer': { value: 0 },
    'deepseek-v4.1-flash-sg': { value: 0.11 },
  }
  const ranked = freeFirstOrder(
    ['hy4flash-free', 'quick-answer', 'deepseek-v4.1-flash', 'deepseek-v4.1-flash-sg'],
    prices,
    'deepseek-v4.1-flash',
    'intl',
    { WB_INTL_MODEL_ALIAS: '0' },
  )
  assert.deepEqual(ranked.order, [
    'deepseek-v4.1-flash', 'hy4flash-free', 'quick-answer', 'deepseek-v4.1-flash-sg',
  ])
  assert.equal(ranked.leadDemoted, false)
  assert.equal(ranked.hasPaidFallback, true)
})

test('when flash is not free, the other free models lead instead', () => {
  // Alias on (or promotion expired): Flash costs credits, so it must not lead.
  const prices = {
    'deepseek-v4.1-flash': { value: 0.11 },
    'hy4flash-free': { value: 0 },
  }
  const ranked = freeFirstOrder(
    ['deepseek-v4.1-flash', 'hy4flash-free'],
    prices,
    'deepseek-v4.1-flash',
    'intl',
  )
  assert.deepEqual(ranked.order, ['hy4flash-free', 'deepseek-v4.1-flash'])
  assert.equal(ranked.leadDemoted, true)
})

// ---- full assembly ---------------------------------------------------------
test('readUpstreamTruth marks a gateway/upstream price mismatch', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-up-'))
  try {
    const catalog = path.join(dir, 'catalog')
    fs.mkdirSync(catalog, { recursive: true })
    fs.writeFileSync(path.join(catalog, 'product-config-intl.json'), JSON.stringify({ data: body() }), 'utf8')
    const truth = readUpstreamTruth(dir, {
      intl: [{ id: 'deepseek-v4.1-flash', multiplier: 0.11 }],
      cn: [],
    }, NOW)
    assert.equal(truth.realms.intl.available, true)
    const flash = truth.realms.intl.models.find(m => m.id === 'deepseek-v4.1-flash')
    // The gateway publishes 0.11; the upstream says free via a live promotion.
    assert.equal(flash.publishedValue, 0.11)
    assert.equal(flash.value, 0)
    assert.equal(flash.mismatch, true)
    assert.equal(flash.promotionLabel, 'Free now')
    assert.equal(flash.backendRelease, '1017')
    assert.equal(flash.description, '已更新至 V4.1-Flash-1017最新版')
    // A model the gateway prices the same way is not flagged.
    const sg = truth.realms.intl.models.find(m => m.id === 'deepseek-v4.1-flash-sg')
    assert.equal(sg.mismatch, false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a missing archive is reported as unavailable rather than throwing', () => {
  const truth = readUpstreamTruth('C:/definitely/not/here', { intl: [], cn: [] }, NOW)
  assert.equal(truth.realms.intl.available, false)
  assert.equal(truth.realms.cn.available, false)
  assert.deepEqual(truth.promotions, [])
})

test('collectModelEntries dedupes nested model arrays', () => {
  const entries = collectModelEntries({
    data: { models: [{ id: 'a', credits: 'x0.10' }] },
    agents: [{ models: [{ id: 'a', credits: 'x9.99' }, { id: 'b', credits: 'x0.20' }] }],
  })
  assert.equal(entries.size, 2)
  assert.equal(entries.get('a').credits, 'x0.10', 'first occurrence wins')
})

test('catalogArchivePath names the realm file the gateway writes', () => {
  assert.equal(
    catalogArchivePath('D:/wb', 'intl').replace(/\\/g, '/'),
    'D:/wb/catalog/product-config-intl.json',
  )
})

test('readCatalogArchive unwraps the data envelope', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-up-'))
  try {
    fs.mkdirSync(path.join(dir, 'catalog'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'catalog', 'product-config-cn.json'), JSON.stringify({ data: { models: [{ id: 'x' }] } }), 'utf8')
    const read = readCatalogArchive(dir, 'cn')
    assert.deepEqual(read.models, [{ id: 'x' }])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

console.log(`\nALL PASS (${passed})`)
