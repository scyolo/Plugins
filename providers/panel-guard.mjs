import { createHash, randomUUID } from "node:crypto"
import { mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

const DAY = 86_400_000

function periodEnd(site, now) {
  const offset = (8 - (site.resetHour ?? 0)) * 3_600_000
  return (Math.floor((now + offset) / DAY) + 1) * DAY - offset
}

function retryTime(value, now) {
  const text = value?.trim() || ""
  const at = /^\d+$/.test(text) ? now + Number(text) * 1000 : Date.parse(text)
  const valid = Number.isFinite(at) && at <= 8.64e15 && (Number.isSafeInteger(Number(text)) || text === new Date(at).toUTCString())
  return Math.max(now + 60_000, valid ? at : now + 30 * 60_000)
}

function limited(until) {
  const time = new Date(until).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })
  return { outcome: "inactive", until, message: `站点限流，已暂停至北京时间 ${time}。` }
}

function intervention(input, message) {
  const outcome = input?.magpie?.checkinActionRequired ? "action_required" : "failed"
  return { outcome, message }
}

function problemCode({ status, layers = [], retryAfter }, gateway) {
  const codes = [status, ...layers.flatMap(layer => [layer?.code, layer?.error?.code])].map(String)
  const error = layers.flatMap(layer => [layer?.code, layer?.reason, layer?.message,
    layer?.error, layer?.error?.code, layer?.error?.message]).filter(v => typeof v === "string").join(" ")
  if (codes.includes("429") || (status === 503 && retryAfter) ||
      /rate[_ -]?limit|too many requests|请求过于频繁|限流/i.test(error)) return "rate"
  if (layers.some(layer => layer?.captcha_required || layer?.turnstile_required || layer?.requires_captcha) ||
      /captcha|turnstile|人机验证|验证码/i.test(error)) return "captcha"
  if (layers.some(layer => layer?.action_required || layer?.verification_required) ||
      /action_required|verification_required|风控|访问受限/i.test(error)) return "manual"
  // A model key may lack usage permissions while the panel is authorized.
  if (gateway) return
  if (codes.includes("401") || /请先登录|unauthorized|invalid_token|token_expired|令牌已过期/i.test(error)) return "expired"
  if (codes.includes("403") || /forbidden|access.denied/i.test(error)) return "manual"
}

// A per-period exclusive file survives process restarts and concurrent Bun
// hosts. The reservation itself is the safe result if a POST is interrupted.
function records(input, site) {
  const root = input?.directory && (process.env.MAGPIE_SUITE_DATA_DIR || resolve(input.directory, "magpie-suite"))
  const directory = root && join(root, "checkins", site.id)
  const memory = new Map()

  function read(name) {
    if (!directory) return memory.get(name)
    try {
      return readFileSync(join(directory, name), "utf8")
    } catch (error) {
      if (error.code !== "ENOENT") throw error
    }
  }

  function save(name, value, exclusive = false) {
    if (!directory) {
      if (exclusive && memory.has(name)) return false
      memory.set(name, value)
      return true
    }
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const file = join(directory, name)
    const target = exclusive ? file : `${file}.${randomUUID()}.tmp`
    try {
      writeFileSync(target, value, { flag: "wx", mode: 0o600 })
      if (!exclusive) renameSync(target, file)
      return true
    } catch (error) {
      if (exclusive && error.code === "EEXIST") return false
      if (!exclusive) {
        try { unlinkSync(target) } catch { /* no temporary file */ }
      }
      throw error
    }
  }

  // Each rate-limit reply gets its own deadline. Concurrent hosts cannot
  // shorten a longer wait by racing to replace a single file.
  function retryUntil(now) {
    let files
    try {
      files = directory ? readdirSync(directory) : memory.keys()
    } catch (error) {
      if (error.code === "ENOENT") return 0
      throw error
    }
    let latest = 0
    for (const name of files) {
      const match = /^(retry|(?:pause-)?[a-f0-9]{64})-(\d{1,16})$/.exec(name)
      if (!match) continue
      const until = Number(match[2])
      if (until <= now) {
        if (!directory) memory.delete(name)
        else {
          try { unlinkSync(join(directory, name)) } catch { /* another host may have removed it */ }
        }
      } else if (match[1] === "retry") latest = Math.max(latest, until)
    }
    return latest
  }
  return { read, save, retryUntil }
}

export function createPanelGuard(site, input, requestJson) {
  const store = records(input, site)
  const storageError = intervention(input, "本地签到记录不可用，请在官网面板操作。")
  const uncertain = intervention(input, "本周期已尝试签到，结果待确认，请在官网面板核对。")
  const problems = {
    captcha: { outcome: "captcha", message: "请到站点面板完成人工验证和签到。" },
    expired: intervention(input, "面板授权已过期或无效，请重新授权。"),
    manual: intervention(input, "站点要求人工处理，请到官网面板核对。"),
  }
  let rateLimit = 0

  function cooldown(pauseFile) {
    try {
      const now = Date.now()
      rateLimit = Math.max(rateLimit, store.retryUntil(now))
      if (rateLimit > now) return limited(rateLimit)
      const code = store.read(pauseFile)
      if (code !== undefined) return Object.hasOwn(problems, code) ? problems[code] : storageError
    } catch {
      return storageError
    }
  }

  async function request(url, token, signal, { gateway = false, period } = {}) {
    signal?.throwIfAborted()
    const id = createHash("sha256").update(token).digest("hex")
    const pauseFile = `pause-${id}-${periodEnd(site, Date.now())}`
    const blocked = cooldown(pauseFile) ?? period?.reserve()
    if (blocked) return { problem: blocked }
    const result = await requestJson(url, token, signal, period ? "POST" : "GET")
    const code = problemCode(result, gateway)
    if (!code) return result
    try {
      if (code === "rate") {
        rateLimit = Math.max(rateLimit, retryTime(result.retryAfter, Date.now()))
        store.save(`retry-${rateLimit}`, "limited", true)
        return { problem: cooldown(pauseFile) ?? limited(rateLimit) }
      }
      store.save(pauseFile, code)
      return { problem: problems[code] }
    } catch {
      return { problem: storageError }
    }
  }

  function period({ scope, tokenScope }) {
    const until = periodEnd(site, Date.now())
    // Older accounts have only the token. New accounts also keep the
    // verified panel identity, so a token rotation shares the same period.
    const files = [...new Set([scope, tokenScope])].map(id => `${id}-${until}`)
    const done = { outcome: "done", message: "本周期已签到。", until }
    function previous() {
      try {
        const values = files.map(store.read)
        if (values.every(value => value === undefined)) return
        const completed = values.includes("done")
        for (const [index, file] of files.entries()) {
          if (values[index] === undefined) store.save(file, completed ? "done" : "pending", true)
        }
        return completed ? done : uncertain
      } catch {
        return storageError
      }
    }
    function reserve() {
      if (Date.now() >= until) return intervention(input, "签到周期已切换，请刷新状态。")
      try {
        for (const file of files) {
          if (!store.save(file, "pending", true)) return previous() ?? uncertain
        }
      } catch {
        return storageError
      }
    }
    function complete() {
      for (const file of files) {
        try { store.save(file, "done") } catch { /* the reservation still blocks duplicate submissions */ }
      }
    }
    return { until, previous, reserve, complete }
  }
  return {
    read: (path, panel, signal) => request(`${site.panelSite}${path}`, panel, signal),
    usage: (key, signal) => request(`${site.baseUrl}/usage`, key, signal, { gateway: true }),
    submit: (panel, signal, period) => request(`${site.panelSite}${site.checkin.claimPath}`, panel, signal, { period }),
    period, uncertain,
  }
}
