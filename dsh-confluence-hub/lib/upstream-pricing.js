// ---------------------------------------------------------------------------
// Upstream truth: real prices, running promotions, and free-first routing
//
// `/v1/models` is the gateway's *curated* view. Two things make it disagree with
// what the upstream actually charges:
//
//   1. `merge_catalog()` refuses to let a live `x0.00` overwrite a bundled
//      "known-paid" value (issue #774). That guard was right when the intl exit
//      really did bill DeepSeek Flash at 0.11x, but the upstream has since made
//      it free again — so the guard now hides a real price cut.
//   2. `modelPromotions[]` (the banner that says 「Free now」 and a date range) is
//      not parsed by the gateway at all, so a time-limited free window is
//      invisible through the panel API.
//
// Both live in the raw `/v3/config` body, which the gateway archives to
// `catalog/product-config-<realm>.json` on every successful pull. This module
// reads that archive — the freshest local evidence of what the upstream says —
// and derives:
//
//   * the real multiplier per model (promotion applied, with its window),
//   * the running promotions themselves, so they can be shown and dated,
//   * a free-first candidate order (free model first, paid only as a fallback).
//
// It never writes to the gateway. Everything here is a read of a file the
// gateway already wrote.
// ---------------------------------------------------------------------------
import fs from 'node:fs'
import path from 'node:path'

/** Where the gateway archives its last successful `/v3/config` pull. */
export function catalogArchivePath(gatewayDir, realm) {
  return path.join(String(gatewayDir || ''), 'catalog', `product-config-${realm}.json`)
}

/** Read + parse one realm's archived catalogue, or null. */
export function readCatalogArchive(gatewayDir, realm) {
  try {
    const raw = fs.readFileSync(catalogArchivePath(gatewayDir, realm), 'utf8')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    // The archive stores the whole response body; the payload sits under `data`
    // in the API answer but the file also carries top-level config sections.
    const body = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed
    return body
  } catch {
    return null
  }
}

/** Every `models[]` entry anywhere in the body, deduped by id, first wins. */
export function collectModelEntries(body) {
  const out = new Map()
  const walk = node => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (Array.isArray(node.models)) {
      for (const item of node.models) {
        if (!item || typeof item !== 'object') continue
        const id = String(item.id ?? '').trim()
        if (!id || out.has(id)) continue
        out.set(id, item)
      }
    }
    for (const value of Object.values(node)) walk(value)
  }
  walk(body)
  return out
}

/**
 * The dated backend release named by an upstream model description.
 *
 * `deepseek-v4.1-flash` remains the WorkBuddy request id. DeepSeek's 1214
 * release changes the model served behind that id, not the id itself. Read
 * the release advertised by each realm independently: during the rollout a
 * realm may still explicitly describe 1017, which must not be overwritten by
 * a global "latest" badge.
 */
export function backendRelease(model) {
  const text = [model?.id, model?.name, model?.description, model?.descriptionZh, model?.descriptionEn]
    .map(value => String(value ?? '')).join(' ')
  const match = text.match(/\bv4\.1[-\s]*flash[-\s]*(\d{4})\b/i)
  return match ? match[1] : ''
}

/**
 * A response fingerprint is evidence of the backend release; a catalogue
 * description is only a claim and can lag behind the rollout.
 *
 * WorkBuddy's stream may return only its stable logical model id, with no
 * system_fingerprint or model_version. Do not infer 1214 from a 384K output
 * limit or rewrite that logical id to a physical snapshot name.
 */
export function responseModelEvidence(payload, headers = {}) {
  const metadata = { ...(headers || {}) }
  // Explicit fingerprints take precedence over the logical model id.
  if (payload?.system_fingerprint) metadata['x-system-fingerprint'] = payload.system_fingerprint
  if (payload?.model_version) metadata['x-model-version'] = payload.model_version
  if (payload?.model && typeof payload.model === 'string') metadata['x-model-id'] = payload.model
  const candidates = []
  for (const [key, value] of Object.entries(metadata)) {
    const normalizedKey = String(key).toLowerCase().replaceAll('_', '-')
    if (!['x-model-id', 'x-model-version', 'x-system-fingerprint', 'system-fingerprint', 'served-model', 'x-served-model'].includes(normalizedKey)) continue
    const text = String(value ?? '').trim()
    if (!text || text.toLowerCase() === 'deepseek-v4.1-flash') continue
    if (/deepseek[-\s]*v4\.1[-\s]*flash/i.test(text)) candidates.push({ field: normalizedKey, value: text })
  }
  if (candidates.length === 0) return { status: 'unavailable', release: '', field: '', value: '' }
  const candidate = candidates[0]
  const match = candidate.value.match(/v4\.1[-\s]*flash[-\s]*(\d{4})\b/i)
  return {
    status: match ? 'fingerprint' : 'unrecognized',
    release: match ? match[1] : '',
    field: candidate.field,
    value: candidate.value.slice(0, 160),
  }
}

/** Parse one promotion into a display-ready shape, or null when unusable. */
export function normalizePromotion(raw, now = new Date()) {
  if (!raw || typeof raw !== 'object' || raw.enabled === false) return null
  const id = String(raw.id ?? '').trim()
  if (!id) return null
  const discount = raw.discount && typeof raw.discount === 'object' ? raw.discount : {}
  const factor = Number(discount.factor)
  const discounted = String(discount.discountedCredits ?? '').trim()
  const modelIds = (Array.isArray(raw.modelIds) ? raw.modelIds : [])
    .map(item => String(item ?? '').trim())
    .filter(Boolean)
  if (modelIds.length === 0) return null

  const schedule = raw.schedule && typeof raw.schedule === 'object' ? raw.schedule : {}
  const validFrom = String(schedule.validFrom ?? '').trim()
  const validUntil = String(schedule.validUntil ?? '').trim()
  const from = validFrom ? Date.parse(validFrom) : NaN
  const until = validUntil ? Date.parse(validUntil) : NaN
  const nowMs = now.getTime()
  // An unparseable window is treated as "open", not as expired: hiding a live
  // promotion because its dates looked odd is worse than showing an extra row.
  const started = Number.isNaN(from) ? true : nowMs >= from
  const ended = Number.isNaN(until) ? false : nowMs >= until

  const badge = raw.badge && typeof raw.badge === 'object' ? raw.badge : {}
  return {
    id,
    label: String(badge.label ?? '').trim() || '优惠',
    color: String(badge.color ?? '').trim(),
    kind: String(raw.kind ?? '').trim() || 'discount',
    modelIds,
    /** 0 means "free while this runs"; null when the payload gave no factor. */
    factor: Number.isFinite(factor) ? factor : null,
    discountedCredits: discounted,
    validFrom,
    validUntil,
    daily: Array.isArray(schedule.daily) ? schedule.daily : [],
    hoverText: String(
      (raw.hover && (raw.hover.textZh || raw.hover.text)) ?? '',
    ).trim(),
    active: started && !ended,
    upcoming: !started && !ended,
    expired: ended,
  }
}

/** All promotions in a body, newest-relevant first (active, then upcoming). */
export function readPromotions(body, now = new Date()) {
  const raw = Array.isArray(body?.modelPromotions) ? body.modelPromotions : []
  const out = []
  for (const item of raw) {
    const promotion = normalizePromotion(item, now)
    if (promotion) out.push(promotion)
  }
  const rank = promo => (promo.active ? 0 : (promo.upcoming ? 1 : 2))
  out.sort((a, b) => (rank(a) - rank(b)) || a.id.localeCompare(b.id))
  return out
}

/**
 * The multiplier the upstream actually charges right now.
 *
 * A running promotion replaces the list price (`displayMode: "replace"` with
 * `factor: 0` is how 「Free now」 is expressed), so the promotion wins over the
 * raw `credits`. The result carries `source` so the UI can say which one won
 * rather than presenting a derived number as if it were the list price.
 */
export function effectiveCredits(modelId, listCredits, promotions, now = new Date()) {
  const id = String(modelId ?? '').trim()
  const base = String(listCredits ?? '').trim()
  const listValue = parseCreditsLocal(base)
  for (const promotion of Array.isArray(promotions) ? promotions : []) {
    if (!promotion || promotion.active !== true) continue
    if (!promotion.modelIds.includes(id)) continue
    if (promotion.factor === null) continue
    // `factor` is a multiplier on the list price: 0 → free, 0.5 → half price.
    // Round before formatting: `0.69 * 0.5` is 0.34499999999999997 in binary
    // floating point, and `toFixed(2)` would then print 0.34 instead of 0.35.
    const raw = Number.isFinite(listValue) ? listValue * promotion.factor : 0
    const value = Math.round(raw * 100) / 100
    return {
      credits: promotion.factor === 0 ? 'x0.00' : `x${value.toFixed(2)}`,
      value,
      source: 'promotion',
      promotion,
      listCredits: base,
      listValue,
    }
  }
  return {
    credits: base,
    value: listValue,
    source: 'list',
    promotion: null,
    listCredits: base,
    listValue,
  }
}

/** Local copy so this module does not import the snapshot layer's parser. */
function parseCreditsLocal(value) {
  const raw = typeof value === 'string' ? value.trim() : String(value ?? '').trim()
  if (!raw) return null
  const match = raw.match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  const parsed = Number(match[0])
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * Pair free and paid siblings from the upstream's own `ModelRateLimitCap`.
 *
 * The upstream declares the relationship explicitly — `freeId` / `paidId` on one
 * display line — which is the authoritative answer to "what is the free version
 * of this model". Deriving it by name ("strip -sg") would guess; this reads it.
 */
export function readTierPairs(body) {
  const lines = body?.productFeaturesConfig?.ModelRateLimitCap?.lines
  const out = []
  for (const line of Array.isArray(lines) ? lines : []) {
    if (!line || typeof line !== 'object') continue
    const freeId = String(line.freeId ?? '').trim()
    const paidId = String(line.paidId ?? '').trim()
    if (!freeId && !paidId) continue
    out.push({
      displayName: String(line.displayName ?? '').trim(),
      freeId,
      paidId,
      allowPaidSwitch: line.allowPaidSwitch === true,
    })
  }
  return out
}

/**
 * Outbound aliases the intl exit applies to a model id.
 *
 * The gateway's intl alias is adaptive in current builds: if the live
 * `/v3/config` advertises `deepseek-v4.1-flash`, the request keeps that id even
 * though its static fallback still names the paid `-sg` sibling. Older builds,
 * a forced alias, or an incomplete live catalogue still use that fallback.
 * Routing must therefore use the same archived live catalogue as the gateway,
 * not treat every enabled alias as an unconditional remap.
 *
 * `BYPASS_ALIAS_ENV` is the environment variable that disables it. When it is set
 * to a false-ish value the alias is off and this must return identity.
 * `liveModelIds` is the advertised intl catalogue; omit it for the conservative
 * legacy/unknown-catalogue behaviour.
 */
export const INTL_OUTBOUND_ALIASES = {
  'deepseek-v4.1-flash': 'deepseek-v4.1-flash-sg',
}

/** True when the intl outbound alias is in force (the gateway's default). */
export function intlAliasEnabled(env = process.env) {
  const raw = String(env.WB_INTL_MODEL_ALIAS ?? '').trim().toLowerCase()
  return !['0', 'false', 'no', 'off'].includes(raw)
}

/**
 * The model id that actually leaves the gateway for `modelId` on `realm`.
 *
 * On the intl exit this applies the gateway's own alias; every other realm, and
 * every id the alias does not name, passes through unchanged.
 */
export function effectiveOutboundModel(modelId, realm, env = process.env, liveModelIds) {
  const id = String(modelId ?? '').trim()
  if (String(realm ?? '') !== 'intl') return id
  if (!intlAliasEnabled(env)) return id
  const raw = String(env.WB_INTL_MODEL_ALIAS ?? '').trim().toLowerCase()
  const forced = ['1', 'true', 'yes', 'on', 'force'].includes(raw)
  // With no live archive, preserve the gateway's static fallback. An explicitly
  // forced alias bypasses the advertised catalogue, just as it does upstream.
  if (!forced && liveModelIds !== undefined && liveModelIds !== null) {
    const advertised = liveModelIds instanceof Set
      ? liveModelIds
      : new Set(Array.isArray(liveModelIds) ? liveModelIds : [])
    if (advertised.has(id.toLowerCase())) return id
  }
  return INTL_OUTBOUND_ALIASES[id] || id
}

/**
 * Build the free-first order for automatic daily activity.
 *
 * The rule is: **`deepseek-v4.1-flash` leads whenever it is genuinely free**, the
 * remaining free models exist only as a fallback behind it, and paid models come
 * last. Two details decide whether "free" is true:
 *
 *  * the intl alias — when its fallback sends Flash to the paid `-sg` build,
 *    Flash is NOT free no matter what its list price says. A live base-id entry
 *    suppresses that fallback in current gateway builds;
 *  * the price and running promotion are read independently — an expired
 *    promotion cannot revoke a catalogue's explicit x0.00 price.
 *
 * `lead` names the model that should head the free block (Flash). It only takes
 * the front when it actually prices at 0; otherwise it falls in with the paid
 * fallbacks and the other free models lead instead.
 */
export function freeFirstOrder(candidates, prices, lead, realm, env = process.env, liveModelIds) {
  const list = (Array.isArray(candidates) ? candidates : [])
    .map(item => String(item ?? '').trim())
    .filter(Boolean)
  const seen = new Set()
  const unique = []
  for (const id of list) {
    if (seen.has(id)) continue
    seen.add(id)
    unique.push(id)
  }
  const priceOf = id => {
    // Charge what the *outbound* model costs, so an aliased-to-paid id is not
    // mistaken for free.
    const outbound = effectiveOutboundModel(id, realm, env, liveModelIds)
    const row = prices && (prices[outbound] || prices[id])
    return row && Number.isFinite(row.value) ? row.value : null
  }
  const isFree = id => priceOf(id) === 0
  const leadId = String(lead ?? '').trim()
  const free = unique.filter(isFree)
  const paid = unique.filter(id => !isFree(id))
  const outboundLead = effectiveOutboundModel(leadId, realm, env, liveModelIds)
  const demotionReason = unique.includes(leadId) && !isFree(leadId)
    ? (priceOf(leadId) === null ? 'unknown-price'
      : (outboundLead !== leadId ? 'alias' : 'paid'))
    : ''

  // The lead model heads the free block when it is genuinely free. A paid lead is
  // just another paid fallback and must not jump the queue.
  if (leadId && isFree(leadId)) {
    const index = free.indexOf(leadId)
    if (index > 0) {
      free.splice(index, 1)
      free.unshift(leadId)
    }
  }
  const order = [...free, ...paid]
  return {
    order,
    free,
    paid,
    /** Why the preferred model was demoted, for an honest UI explanation. */
    demotionReason,
    /** The model this plan wants first, whether or not it could be honoured. */
    lead: leadId,
    /** True when the lead model had to be demoted because it is not free. */
    leadDemoted: unique.includes(leadId) && !isFree(leadId),
    /** True when the order ends up reaching for a paid model at all. */
    hasPaidFallback: paid.length > 0,
    /** id → the model the gateway actually sends, for the ones that differ. */
    aliased: Object.fromEntries(
      unique
        .map(id => [id, effectiveOutboundModel(id, realm, env, liveModelIds)])
        .filter(([id, out]) => out !== id),
    ),
  }
}

/**
 * Assemble everything the 模型倍率 page needs from the two archives.
 *
 * Returns per-realm `{ models, promotions, pairs }` where each model carries both
 * the gateway's published price and the upstream's real one, so a disagreement is
 * visible instead of silently resolved in one direction.
 */
export function readUpstreamTruth(gatewayDir, publishedByRealm, now = new Date()) {
  const realms = ['cn', 'intl']
  const out = { realms: {}, promotions: [], pairs: [], fetchedFrom: '' }
  for (const realm of realms) {
    const body = readCatalogArchive(gatewayDir, realm)
    if (!body) {
      out.realms[realm] = { available: false, models: [], promotions: [], pairs: [] }
      continue
    }
    const entries = collectModelEntries(body)
    const promotions = readPromotions(body, now)
    const pairs = readTierPairs(body)
    const published = (publishedByRealm && publishedByRealm[realm]) || []
    const publishedById = new Map()
    for (const item of published) publishedById.set(String(item.id), item)

    const models = []
    for (const [id, entry] of entries) {
      const listCredits = String(entry.credits ?? '').trim()
      if (!listCredits) continue
      const real = effectiveCredits(id, listCredits, promotions, now)
      const publishedRow = publishedById.get(id)
      const publishedValue = publishedRow && Number.isFinite(publishedRow.multiplier)
        ? publishedRow.multiplier
        : null
      models.push({
        id,
        name: String(entry.name ?? '').trim(),
        description: String(entry.descriptionZh ?? entry.descriptionEn ?? '').trim().slice(0, 1000),
        backendRelease: backendRelease(entry),
        maxOutputTokens: Number(entry.maxOutputTokens ?? 0) || 0,
        listCredits,
        listValue: real.listValue,
        credits: real.credits,
        value: real.value,
        source: real.source,
        promotionId: real.promotion ? real.promotion.id : '',
        promotionLabel: real.promotion ? real.promotion.label : '',
        publishedValue,
        /** True when the gateway's number differs from the upstream's real one. */
        mismatch: publishedValue !== null && real.value !== null && publishedValue !== real.value,
      })
    }
    models.sort((a, b) => a.id.localeCompare(b.id))
    out.realms[realm] = { available: true, models, promotions, pairs }
    for (const promotion of promotions) {
      out.promotions.push({ ...promotion, realm })
    }
    for (const pair of pairs) out.pairs.push({ ...pair, realm })
  }
  return out
}
