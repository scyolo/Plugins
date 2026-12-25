// Pure ESM helpers shared by scripts/release-github.mjs (local author CLI and GitHub Actions).
// - SemVer parsing / comparison / bumping (strict three-part SemVer with optional prerelease).
// - Format-1 plugin market index construction and merging for dsh-plugin-market-index.
// - Deterministic ZIP archive writer (RFC 1951 deflate via node:zlib) and SHA256SUMS upsert.
import zlib from 'node:zlib'

export const MARKET_RELEASE_DEFAULTS = Object.freeze({
  repo: 'scyolo/Plugins',
  branch: 'main',
  packageName: 'dsh-confluence-hub',
  packageDir: 'dsh-confluence-hub',
  legacyPackageDir: 'dsh-workbuddy-hub',
  releaseTagPrefix: 'confluence-hub-v',
  indexFileName: 'market-index.json',
  releasesDirName: 'releases',
})

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/
const FULL_COMMIT_RE = /^[0-9a-f]{40}$/
const PACKAGE_NAME_RE = /^(?:@[a-z0-9-*~][a-z0-9-*._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/
const LANGUAGE_ID_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i

export function isSemver(value) {
  return typeof value === 'string' && SEMVER_RE.test(value.trim())
}

export function parseSemver(value) {
  if (typeof value !== 'string') return null
  const m = SEMVER_RE.exec(value.trim())
  if (!m) return null
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split('.') : null,
  }
}

export function compareSemver(a, b) {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return String(a || '').localeCompare(String(b || ''))
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1
  }
  if (pa.pre === null && pb.pre === null) return 0
  if (pa.pre === null) return 1
  if (pb.pre === null) return -1
  const len = Math.max(pa.pre.length, pb.pre.length)
  for (let i = 0; i < len; i += 1) {
    if (i >= pa.pre.length) return -1
    if (i >= pb.pre.length) return 1
    const x = pa.pre[i]
    const y = pb.pre[i]
    if (x === y) continue
    const nx = /^\d+$/.test(x)
    const ny = /^\d+$/.test(y)
    if (nx && ny) return Number(x) > Number(y) ? 1 : -1
    if (nx) return -1
    if (ny) return 1
    return x > y ? 1 : -1
  }
  return 0
}

export function maxSemver(versions) {
  const list = (Array.isArray(versions) ? versions : []).filter(isSemver).slice()
  list.sort(compareSemver)
  return list.length ? list[list.length - 1] : ''
}

export function bumpSemver(version, kind) {
  const p = parseSemver(version)
  if (!p) throw new Error(`无效 SemVer 版本号：${version}`)
  if (kind === 'major') return `${p.major + 1}.0.0`
  if (kind === 'minor') return `${p.major}.${p.minor + 1}.0`
  if (kind === 'patch') return `${p.major}.${p.minor}.${p.patch + 1}`
  throw new Error(`不支持的版本递增类型：${kind}`)
}

export function inferBumpFromText(text) {
  const s = String(text || '')
  if (/\[major\]/i.test(s)) return 'major'
  if (/\[minor\]/i.test(s)) return 'minor'
  if (/\[patch\]/i.test(s)) return 'patch'
  return ''
}

/**
 * Resolve the version to publish.
 * bump='auto': when package.json version is strictly higher than latestPublishedVersion the author
 * already bumped it manually (honor it); otherwise bump latestPublishedVersion by patch (or the
 * inferred bump from commit text).
 */
export function computeReleaseVersion({ currentVersion, latestPublishedVersion = '', bump = 'auto', commitText = '' } = {}) {
  if (!isSemver(currentVersion)) throw new Error(`package.json 中的 version 不是合法 SemVer：${currentVersion}`)
  const pub = isSemver(latestPublishedVersion) ? latestPublishedVersion : ''
  if (bump === 'none') return currentVersion.trim()
  if (bump === 'major' || bump === 'minor' || bump === 'patch') {
    const base = pub && compareSemver(pub, currentVersion) > 0 ? pub : currentVersion.trim()
    return bumpSemver(base, bump)
  }
  if (bump !== 'auto') throw new Error(`未知 --bump 参数：${bump}（可选 auto|patch|minor|major|none）`)
  if (!pub || compareSemver(currentVersion, pub) > 0) return currentVersion.trim()
  const inferred = inferBumpFromText(commitText) || 'patch'
  return bumpSemver(currentVersion, inferred)
}

export function marketInstallTargetFor(name, version, source) {
  if (source.type === 'npm') return `${name}@${version}`
  const url = source.url.endsWith('.git') ? source.url : `${source.url}.git`
  return `git+${url}#${source.commit}${source.path ? `&path:/${source.path}` : ''}`
}

function assertPackagePath(p) {
  if (typeof p !== 'string' || !p) throw new Error('packageDir 不能为空')
  for (const seg of p.split('/')) {
    if (!/^[A-Za-z0-9._@+-]+$/.test(seg) || seg === '.' || seg === '..') {
      throw new Error(`非法插件目录路径：${p}`)
    }
  }
  return p
}

export function buildPluginMarketEntry({ pkg, commit, publishTimestamp, repo, packageDir }) {
  const d = MARKET_RELEASE_DEFAULTS
  const repoFull = repo || d.repo
  const dir = assertPackagePath(packageDir || d.packageDir)
  const commitSha = String(commit || '').toLowerCase()
  if (!FULL_COMMIT_RE.test(commitSha)) throw new Error(`source.commit 必须是 40 位小写十六进制提交哈希：${commit}`)
  if (!Number.isInteger(publishTimestamp) || publishTimestamp < 0 || publishTimestamp >= 1e11) {
    throw new Error(`publishTimestamp 必须是 [0, 10^11) 内的整数 Unix 秒：${publishTimestamp}`)
  }
  const dshRange = pkg && pkg.engines && typeof pkg.engines.dsh === 'string' ? pkg.engines.dsh : '>=0.3.0'
  return {
    name: String(pkg.name),
    title: { zh: '汇流中枢', en: 'Confluence Hub' },
    description: {
      zh: '在 DSH 中统一管理 WorkBuddy 网关、CodeArts、多渠道模型账号、本机客户端与 API 账号，支持面板内一键自更新。',
      en: 'Manage WorkBuddy gateway, CodeArts, multi-channel model accounts, local clients and API keys in DSH, with one-click self-update inside the panel.',
    },
    icon: `https://raw.githubusercontent.com/${repoFull}/${commitSha}/${dir}/icon.svg`,
    author: 'scyolo',
    homepage: `https://github.com/${repoFull}/tree/${commitSha}/${dir}`,
    repository: { url: `https://github.com/${repoFull}`, directory: dir },
    metadata: { keywords: ['workbuddy', 'codearts', 'model-channels', 'gateway', 'self-update'] },
    versions: [
      {
        version: String(pkg.version),
        publishTimestamp,
        source: {
          type: 'git',
          url: `https://github.com/${repoFull}`,
          commit: commitSha,
          path: dir,
        },
        engines: { dsh: dshRange },
      },
    ],
  }
}

/**
 * Merge our plugin entry into an existing market-index document without clobbering other plugins
 * (e.g. dsh-codearts-hub or magpie-plugin-suite) or dropping our historical versions.
 */
export function mergeMarketIndex(existingDoc, entry, options = {}) {
  const d = MARKET_RELEASE_DEFAULTS
  const maxHistory = Number(options.maxHistory || 20)
  const base = existingDoc && typeof existingDoc === 'object' && !Array.isArray(existingDoc) ? existingDoc : {}
  const out = {
    format: 1,
    title: base.title && typeof base.title === 'object'
      ? base.title
      : { zh: 'scyolo 插件索引', en: 'scyolo plugin index' },
  }
  if (base.description && typeof base.description === 'object') out.description = base.description
  if (base.metadata && typeof base.metadata === 'object' && Object.keys(base.metadata).length > 0) {
    out.metadata = base.metadata
  }

  const legacyName = entry.name === 'dsh-confluence-hub' ? 'dsh-workbuddy-hub' : ''
  const otherPlugins = Array.isArray(base.plugins)
    ? base.plugins.filter(p => p && typeof p.name === 'string' && p.name !== entry.name && p.name !== legacyName)
    : []
  const prior = Array.isArray(base.plugins) ? base.plugins.find(p => p && p.name === entry.name) : null

  const mergedVersions = new Map()
  if (prior && Array.isArray(prior.versions)) {
    for (const v of prior.versions) {
      if (v && isSemver(v.version) && !mergedVersions.has(v.version)) mergedVersions.set(v.version, v)
    }
  }
  for (const v of entry.versions) mergedVersions.set(v.version, v)
  const versions = [...mergedVersions.values()].sort((a, b) => compareSemver(b.version, a.version)).slice(0, maxHistory)

  const mergedEntry = { ...entry, versions }
  out.plugins = [mergedEntry, ...otherPlugins]
  void d
  validateMarketIndexBasics(out)
  return out
}

export function validateMarketIndexBasics(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('索引根节点必须是对象')
  if (doc.format !== 1) throw new Error('索引 format 必须为 1')
  if (!doc.title || typeof doc.title !== 'object' || typeof doc.title.en !== 'string' || !doc.title.en) {
    throw new Error('索引 title 必须包含 en 文本')
  }
  if (!Array.isArray(doc.plugins) || doc.plugins.length === 0) throw new Error('索引 plugins 不能为空')
  const names = new Set()
  for (const p of doc.plugins) {
    if (!p || typeof p.name !== 'string' || !PACKAGE_NAME_RE.test(p.name) || p.name.length > 214) {
      throw new Error(`非法插件包名：${p && p.name}`)
    }
    if (names.has(p.name)) throw new Error(`插件名重复：${p.name}`)
    names.add(p.name)
    if (p.icon !== undefined) {
      const u = new URL(String(p.icon))
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`非法 icon URL：${p.icon}`)
    }
    if (!Array.isArray(p.versions) || p.versions.length === 0) throw new Error(`${p.name} 的 versions 不能为空`)
    const vSeen = new Set()
    for (const v of p.versions) {
      if (!v || !isSemver(v.version)) throw new Error(`${p.name} 版本号非 SemVer：${v && v.version}`)
      if (vSeen.has(v.version)) throw new Error(`${p.name} 版本号重复：${v.version}`)
      vSeen.add(v.version)
      if (!Number.isInteger(v.publishTimestamp) || v.publishTimestamp < 0 || v.publishTimestamp >= 1e11) {
        throw new Error(`${p.name}@${v.version} publishTimestamp 非法`)
      }
      if (!v.source || (v.source.type !== 'git' && v.source.type !== 'npm')) {
        throw new Error(`${p.name}@${v.version} source.type 必须为 git 或 npm`)
      }
      if (v.source.type === 'git') {
        if (!FULL_COMMIT_RE.test(String(v.source.commit || ''))) throw new Error(`${p.name}@${v.version} commit 非 40 位小写哈希`)
        const u = new URL(String(v.source.url || ''))
        if ((u.protocol !== 'https:' && u.protocol !== 'http:') || /\.t(?:ar\.)?gz$/i.test(u.pathname)) {
          throw new Error(`${p.name}@${v.version} source.url 必须是仓库地址：${v.source.url}`)
        }
        if (v.source.path !== undefined) assertPackagePath(v.source.path)
      }
    }
  }
  return true
}

// ---------------- Deterministic ZIP writer (UTF-8 names, deflateRaw) ----------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/**
 * Build a ZIP archive from [{ name, data }] entries. File metadata is normalized so archives are
 * byte-for-byte reproducible for identical file contents and paths.
 */
export function createZipBuffer(entries) {
  const list = Array.isArray(entries) ? entries : []
  if (list.length === 0) throw new Error('ZIP 内容为空')
  if (list.length > 0xffff) throw new Error('ZIP 条目过多')
  const dosTime = 0
  const dosDate = ((2024 - 1980) << 9) | (1 << 5) | 1
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const item of list) {
    const nameBuf = Buffer.from(String(item.name).replace(/\\/g, '/'), 'utf8')
    const data = Buffer.isBuffer(item.data) ? item.data : Buffer.from(item.data)
    const crc = crc32(data)
    const deflated = zlib.deflateRawSync(data, { level: 9 })
    const method = deflated.length < data.length ? 8 : 0
    const stored = method === 8 ? deflated : data

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0x0800, 6)
    lh.writeUInt16LE(method, 8)
    lh.writeUInt16LE(dosTime, 10)
    lh.writeUInt16LE(dosDate, 12)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(stored.length, 18)
    lh.writeUInt32LE(data.length, 22)
    lh.writeUInt16LE(nameBuf.length, 26)
    lh.writeUInt16LE(0, 28)
    localParts.push(lh, nameBuf, stored)

    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0x0800, 8)
    ch.writeUInt16LE(method, 10)
    ch.writeUInt16LE(dosTime, 12)
    ch.writeUInt16LE(dosDate, 14)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(stored.length, 20)
    ch.writeUInt32LE(data.length, 24)
    ch.writeUInt16LE(nameBuf.length, 28)
    ch.writeUInt16LE(0, 30)
    ch.writeUInt16LE(0, 32)
    ch.writeUInt16LE(0, 34)
    ch.writeUInt16LE(0, 36)
    ch.writeUInt32LE(0, 38)
    ch.writeUInt32LE(offset, 42)
    centralParts.push(ch, nameBuf)

    offset += lh.length + nameBuf.length + stored.length
  }
  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(list.length, 8)
  eocd.writeUInt16LE(list.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, centralBuf, eocd])
}

export function upsertSha256Sums(existingText, fileName, sha256Hex) {
  const hex = String(sha256Hex || '').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error(`非法 sha256：${sha256Hex}`)
  const map = new Map()
  for (const line of String(existingText || '').split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line.trim())
    if (m) map.set(m[2].trim(), m[1].toLowerCase())
  }
  map.set(fileName, hex)
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, hash]) => `${hash}  ${name}`)
    .join('\n') + '\n'
}

export { LANGUAGE_ID_RE }
