#!/usr/bin/env node
// Release publisher for 汇流中枢 (dsh-confluence-hub) on GitHub (default: scyolo/Plugins monorepo).
//
// Shared by local CLI runs and .github/workflows/confluence-hub-release.yml so both paths behave identically:
//   1. Bump package.json version (auto keeps manually bumped versions, otherwise patch; or --version X.Y.Z).
//   2. Rebuild client.js and run the offline quality gate (scripts/check.mjs --fast) before any commit.
//   3. Pack dsh-confluence-hub-<v>.tgz via npm pack (same file set pnpm/DSH installs) and build a matching
//      dsh-confluence-hub-<v>.zip whose entries live under dsh-confluence-hub/... (ready for ZIP directory install).
//      Copy both into <repo>/releases/ and update releases/SHA256SUMS.txt; update root README.md table & guide.
//   4. Commit C1 = source + version + artifacts (path-scoped staging only). Commit C2 = market-index.json alone,
//      whose source.commit equals C1's 40-hex SHA. C1 is NEVER rewritten after C2 is written (push-conflict rebase
//      recovery rewrites C2's market-index.json with the rebased C1 SHA), so the index never pins orphan commits.
//   5. Verify C1 is an ancestor of remote main, then create GitHub Release tag confluence-hub-v<v> with
//      target_commitish = C1 and make_latest=false (so releases/latest of sibling plugins such as Magpie is untouched).
//   6. Both commits carry [skip ci] and CI pushes with GITHUB_TOKEN (which never triggers push workflows), plus the
//      workflow path filter only matches dsh-confluence-hub/** and the workflow file, and uses concurrency locking — release loops are impossible.
//   7. Self-install .github/workflows/confluence-hub-release.yml into the monorepo from the canonical template
//      shipped inside the plugin (scripts/github-actions/confluence-hub-release.yml).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  MARKET_RELEASE_DEFAULTS as D,
  isSemver, maxSemver, computeReleaseVersion,
  buildPluginMarketEntry, mergeMarketIndex, validateMarketIndexBasics,
  createZipBuffer, upsertSha256Sums,
} from './market-index-lib.mjs'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const WORKFLOW_REL = '.github/workflows/confluence-hub-release.yml'
const IGNORE_DIR_NAMES = new Set(['.git', 'node_modules', 'coverage', '.cache', '.turbo'])

function toPosix(p) {
  return String(p).split(path.sep).join('/')
}

function tempBaseDir() {
  const dir = process.env.TEMP || process.env.TMP || process.env.TMPDIR || path.join(os.homedir(), 'AppData', 'Local', 'Temp')
  fs.mkdirSync(dir, { recursive: true })
  return fs.realpathSync(dir)
}

function shouldIgnoreFile(name) {
  return /\.(?:tgz|zip|log|tmp)$/i.test(name) ||
    name === '.DS_Store' ||
    name === 'Thumbs.db' ||
    name === 'plugin-self-update.json'
}

export function collectPluginFiles(rootDir) {
  const out = new Map()
  const walk = (dir, relBase) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        if (IGNORE_DIR_NAMES.has(ent.name)) continue
        walk(path.join(dir, ent.name), relBase ? relBase + '/' + ent.name : ent.name)
      } else if (ent.isFile()) {
        if (shouldIgnoreFile(ent.name)) continue
        const rel = relBase ? relBase + '/' + ent.name : ent.name
        out.set(rel, path.join(dir, ent.name))
      }
    }
  }
  walk(rootDir, '')
  return out
}

export function mirrorPluginDirectory(srcDir, destDir) {
  if (path.resolve(srcDir) === path.resolve(destDir)) return { copied: 0, removed: 0, total: collectPluginFiles(srcDir).size, skippedSelf: true }
  fs.mkdirSync(destDir, { recursive: true })
  const srcFiles = collectPluginFiles(srcDir)
  const dstFiles = collectPluginFiles(destDir)
  let removed = 0
  for (const [rel, abs] of dstFiles) {
    if (!srcFiles.has(rel)) {
      fs.rmSync(abs, { force: true })
      removed += 1
    }
  }
  const prune = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory() && !IGNORE_DIR_NAMES.has(ent.name)) prune(path.join(dir, ent.name))
    }
    if (path.resolve(dir) !== path.resolve(destDir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir)
  }
  prune(destDir)
  let copied = 0
  for (const [rel, abs] of srcFiles) {
    const target = path.join(destDir, rel.split('/').join(path.sep))
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const data = fs.readFileSync(abs)
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(data)) {
      fs.copyFileSync(abs, target)
      copied += 1
    }
  }
  return { copied, removed, total: srcFiles.size }
}

function gitOrEmpty(runGit, args) {
  const r = runGit(args, { allowFail: true })
  return r && r.status === 0 ? String(r.stdout || '') : ''
}

function makeGitRunner(cwd, options = {}) {
  const gitBin = options.gitBin || 'git'
  const extraEnv = Object.assign({}, process.env, options.env || {}, {
    GIT_TERMINAL_PROMPT: '0',
  })
  return function runGit(args, opts = {}) {
    const res = spawnSync(gitBin, args, {
      cwd,
      env: extraEnv,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    })
    const record = {
      status: res.status === null ? 1 : res.status,
      stdout: (res.stdout || '').trim(),
      stderr: (res.stderr || '').trim(),
    }
    if (opts.allowFail) return record
    if (record.status !== 0) {
      const err = new Error('git ' + args.join(' ') + ' 失败 (exit ' + record.status + '):\n' + (record.stderr || record.stdout))
      err.stderr = record.stderr
      err.stdout = record.stdout
      throw err
    }
    return record.stdout
  }
}

function gitCommitArgs(runGit, message) {
  const args = []
  const isCi = process.env.GITHUB_ACTIONS === 'true'
  const name = runGit(['config', 'user.name'], { allowFail: true }).stdout
  const email = runGit(['config', 'user.email'], { allowFail: true }).stdout
  if (isCi || !name || !email) {
    const useName = name && !isCi ? name : 'github-actions[bot]'
    const useEmail = email && !isCi ? email : '41898282+github-actions[bot]@users.noreply.github.com'
    args.push('-c', 'user.name=' + useName, '-c', 'user.email=' + useEmail)
  }
  args.push('commit', '--no-verify', '-m', message)
  return args
}

function resolveNpmCli() {
  const candidates = [
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    process.env.npm_execpath ? path.resolve(process.env.npm_execpath) : '',
  ].filter(Boolean)
  for (const c of candidates) {
    if (c.endsWith('.js') && fs.existsSync(c)) return c
  }
  return ''
}

function runProcess(cmd, args, options = {}) {
  const env = Object.assign({}, process.env, options.env || {})
  env.PATH = path.dirname(process.execPath) + path.delimiter + (env.PATH || '')
  const res = spawnSync(cmd, args, {
    cwd: options.cwd,
    env,
    encoding: 'utf8',
    windowsHide: true,
    shell: Boolean(options.shell),
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  })
  const status = res.status === null ? 1 : res.status
  const stdout = res.stdout || ''
  const stderr = res.stderr || ''
  if (status !== 0 && !options.allowFail) {
    throw new Error('命令执行失败 (exit ' + status + '): ' + cmd + ' ' + args.join(' ') +
      '\n--- stdout ---\n' + stdout.slice(-4000) + '\n--- stderr ---\n' + stderr.slice(-4000))
  }
  return { status, stdout, stderr }
}

export function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

export function updateMonorepoReadme(readmeText, info) {
  const version = info.version
  const packageDir = info.packageDir
  const repo = info.repo
  let text = String(readmeText || '')
  const row = '| ' + packageDir + ' | ' + version + ' | 汇流中枢（原 WorkBuddy 中枢）：统一管理 WorkBuddy 网关、CodeArts、多渠道模型账号与本机客户端，支持面板内一键自更新与 DSH 发现页更新 | [使用说明](' + packageDir + '/) · [下载 ZIP](releases/' + packageDir + '-' + version + '.zip) |'
  const lines = text.split(/\r?\n/)
  let replaced = false
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].startsWith('|') && (lines[i].includes('| dsh-workbuddy-hub |') || lines[i].includes('| dsh-confluence-hub |'))) {
      lines[i] = row
      replaced = true
    }
  }
  if (!replaced) {
    const sepIdx = lines.findIndex(l => /^\|\s*-{3,}/.test(l))
    if (sepIdx >= 0) lines.splice(sepIdx + 1, 0, row)
    else lines.push('', '| 插件 | 版本 | 说明 | 目录 |', '|---|---|---|---|', row, '')
  }
  text = lines.join('\n')

  const sectionBody = [
    '### 汇流中枢安装与更新',
    '',
    '- **面板一键自更新（推荐）**：已安装汇流中枢的用户打开面板顶部「插件更新」入口，点击「一键更新」即可升级到最新版（自动下载 Release 的 .tgz 安装包并自动回滚兜底）。也可在 DSH「设置 → 插件 → 插件详情」点击「一键更新」。',
    '- **Git 在线源安装 / 官方发现页更新**：在「设置 → 插件」添加插件并填入：',
    '',
    '    git+https://github.com/' + repo + '.git#main&path:/' + packageDir,
    '',
    '  使用上述 Git 源安装后，DSH 官方「发现」页也会显示原生更新提示。也可在「发现」页点击「添加索引」添加：https://raw.githubusercontent.com/' + repo + '/main/market-index.json',
    '',
    '- **ZIP 目录安装**：下载 [dsh-confluence-hub-' + version + '.zip](releases/' + packageDir + '-' + version + '.zip) 解压后，在 DSH「插件」页「添加插件」选中 ' + packageDir + ' 目录；之后在面板内即可一键自更新（首次自更新会自动切换为在线托管源）。',
    '- **版本与数据安全**：每次发布包含固定提交安装源（不可变 SHA）、.tgz/.zip 安装包与 SHA256SUMS 校验；账号与渠道数据保存在 ~/.dsh/ 下，更新插件不会丢失账号。',
  ].join('\n')

  const m = /^### 汇流中枢安装与更新\s*$/m.exec(text)
  if (m) {
    const start = m.index
    const rest = text.slice(start + m[0].length)
    const nextH = /\n##?\s/.exec(rest)
    const end = nextH ? start + m[0].length + nextH.index : text.length
    text = text.slice(0, start) + sectionBody + '\n' + (nextH ? '\n' + text.slice(end).replace(/^\n+/, '') : '\n')
  } else {
    const installIdx = text.indexOf('## 安装打包插件')
    if (installIdx >= 0) {
      const afterInstall = text.indexOf('\n## ', installIdx + 4)
      const insertAt = afterInstall >= 0 ? afterInstall : text.length
      text = text.slice(0, insertAt).trimEnd() + '\n\n' + sectionBody + '\n' + (afterInstall >= 0 ? '\n' + text.slice(insertAt).trimStart() : '')
    } else {
      text = text.trimEnd() + '\n\n## 安装打包插件\n\n' + sectionBody + '\n'
    }
  }
  return text.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

export function generateReleaseNotes(runGit, info) {
  const version = info.version
  const commit = info.commit
  const bt = String.fromCharCode(96)
  const bullets = []
  if (runGit && info.fromRef) {
    const log = runGit(['log', '--no-merges', '--pretty=%s', '-n', '30', info.fromRef + '..' + commit, '--', D.packageDir, D.legacyPackageDir], { allowFail: true })
    if (log.status === 0 && log.stdout) {
      for (const line of log.stdout.split(/\r?\n/)) {
        const s = line.replace(/\s*\[skip ci\]/gi, '').trim()
        if (!s || /^chore\(market\):/i.test(s) || /^chore\(confluence-hub\):/i.test(s) || /^Merge /i.test(s)) continue
        bullets.push('- ' + s)
      }
    }
  }
  if (bullets.length === 0) bullets.push('- 汇流中枢 v' + version + ' 版本更新与稳定性改进。')
  return [
    '## 汇流中枢 v' + version,
    '',
  ].concat(bullets, [
    '',
    '### 安装与更新',
    '- **面板一键更新**：打开面板顶部「插件更新」入口，点击「一键更新到最新版本」（自动使用 ' + bt + D.packageName + '-' + version + '.tgz' + bt + ' 安装包，失败自动回滚）。',
    '- **固定提交在线安装**：' + bt + 'git+https://github.com/scyolo/Plugins.git#' + commit + '&path:/' + D.packageDir + bt + '（锁定本次发布提交，DSH 发现页可追踪同仓库后续更新）。',
    '- **手动目录安装**：下载 ' + bt + D.packageName + '-' + version + '.zip' + bt + ' 解压得到 ' + bt + D.packageDir + '/' + bt + ' 目录，在 DSH 插件管理中「添加插件」选择该目录。',
    '- 渠道账号与网关配置保存在用户配置目录（' + bt + '~/.dsh/workbuddy-hub' + bt + '、' + bt + 'channel-pack' + bt + ' 等），更新插件不会删除账号数据。',
    '',
  ]).join('\n')
}

function parseRemoteTagSha(lsRemoteOutput) {
  const lines = String(lsRemoteOutput || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  let direct = ''
  for (const line of lines) {
    const parts = line.split(/\s+/)
    const sha = parts[0]
    const ref = parts[1] || ''
    if (ref.endsWith('^{}')) return sha.toLowerCase()
    if (!direct) direct = sha.toLowerCase()
  }
  return direct
}

function resolveGhBinary() {
  const probe = runProcess('gh', ['--version'], { allowFail: true })
  if (probe.status === 0) return 'gh'
  if (process.platform === 'win32') {
    for (const candidate of ['C:\\Program Files\\GitHub CLI\\gh.exe', 'C:\\Program Files (x86)\\GitHub CLI\\gh.exe']) {
      if (fs.existsSync(candidate)) return candidate
    }
  }
  return ''
}

export async function createGitHubRelease(options, deps = {}) {
  const repo = options.repo
  const tag = options.tag
  const commit = options.commit
  const title = options.title
  const notes = options.notes
  const tgzPath = options.tgzPath
  const zipPath = options.zipPath
  const apiBase = options.apiBase
  const fetchImpl = deps.fetchImpl || globalThis.fetch
  const effectiveToken = options.token || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || ''

  if (effectiveToken) {
    const base = String(apiBase || process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '')
    const headers = {
      authorization: 'Bearer ' + effectiveToken,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'dsh-confluence-hub-release',
    }
    const createRes = await fetchImpl(base + '/repos/' + repo + '/releases', {
      method: 'POST',
      headers: Object.assign({}, headers, { 'content-type': 'application/json' }),
      body: JSON.stringify({
        tag_name: tag,
        target_commitish: commit,
        name: title,
        body: notes,
        draft: false,
        prerelease: false,
        make_latest: 'false',
      }),
    })
    const createText = await createRes.text()
    if (!createRes.ok) {
      throw new Error('GitHub 创建 Release 失败 (HTTP ' + createRes.status + '): ' + createText.slice(0, 800))
    }
    const release = JSON.parse(createText)
    const uploadBase = String(release.upload_url || '').replace(/\{[^}]*\}$/, '')
    if (!uploadBase) throw new Error('GitHub 创建 Release 响应缺少 upload_url')

    const uploadAsset = async (filePath, contentType) => {
      const name = path.basename(filePath)
      const bytes = fs.readFileSync(filePath)
      const res = await fetchImpl(uploadBase + '?name=' + encodeURIComponent(name), {
        method: 'POST',
        headers: Object.assign({}, headers, {
          'content-type': contentType,
          'content-length': String(bytes.length),
        }),
        body: bytes,
      })
      const text = await res.text()
      if (!res.ok) throw new Error('上传 Release 资产 ' + name + ' 失败 (HTTP ' + res.status + '): ' + text.slice(0, 500))
      return JSON.parse(text)
    }
    const upTgz = await uploadAsset(tgzPath, 'application/gzip')
    const upZip = await uploadAsset(zipPath, 'application/zip')
    return {
      mode: 'api',
      releaseUrl: release.html_url || ('https://github.com/' + repo + '/releases/tag/' + tag),
      id: release.id,
      assets: [upTgz, upZip].map(a => a && a.name).filter(Boolean),
    }
  }

  const ghBin = options.ghBin || resolveGhBinary()
  if (!ghBin) throw new Error('未找到 GitHub 凭据：请设置 GH_TOKEN/GITHUB_TOKEN 环境变量，或安装并登录 gh CLI')
  const tmpNotes = path.join(path.dirname(tgzPath), 'RELEASE_NOTES.md')
  fs.writeFileSync(tmpNotes, notes, 'utf8')
  runProcess(ghBin, [
    'release', 'create', tag, tgzPath, zipPath,
    '--repo', repo,
    '--target', commit,
    '--title', title,
    '--notes-file', tmpNotes,
    '--latest=false',
  ], { cwd: path.dirname(tgzPath), shell: ghBin.endsWith('.cmd') })
  return {
    mode: 'gh',
    releaseUrl: 'https://github.com/' + repo + '/releases/tag/' + tag,
    assets: [path.basename(tgzPath), path.basename(zipPath)],
  }
}

function installWorkflowFile(checkout) {
  const tplPath = path.join(PLUGIN_ROOT, 'scripts', 'github-actions', 'confluence-hub-release.yml')
  if (!fs.existsSync(tplPath)) return null
  const content = fs.readFileSync(tplPath, 'utf8')
  const target = path.join(checkout, WORKFLOW_REL)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== content) {
    fs.writeFileSync(target, content, 'utf8')
  }
  return WORKFLOW_REL
}

function detectCheckoutFromCwd(cwd, packageDir) {
  let dir = path.resolve(cwd)
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(dir, '.git')) &&
      (fs.existsSync(path.join(dir, packageDir, 'package.json')) || fs.existsSync(path.join(dir, D.legacyPackageDir, 'package.json')))) {
      return fs.realpathSync(dir)
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return ''
}

function isInsideDir(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

export async function runRelease(options = {}, deps = {}) {
  const env = process.env
  const repo = options.repo || env.CONFLUENCE_RELEASE_REPO || D.repo
  const branch = options.branch || env.CONFLUENCE_RELEASE_BRANCH || D.branch
  const packageName = options.packageName || D.packageName
  const packageDir = options.packageDir || D.packageDir
  const remote = options.remote || 'origin'
  const tagPrefix = options.releaseTagPrefix || D.releaseTagPrefix
  const tagFor = v => tagPrefix + v
  const dryRun = Boolean(options.dryRun)
  const noPush = Boolean(options.noPush || dryRun)
  const skipGithubRelease = Boolean(options.skipGithubRelease || dryRun || noPush)

  let checkout = options.checkout || env.CONFLUENCE_RELEASE_CHECKOUT || ''
  if (checkout) checkout = path.resolve(checkout)
  if (!checkout) checkout = detectCheckoutFromCwd(process.cwd(), packageDir)

  if (!checkout && fs.existsSync(path.join(PLUGIN_ROOT, '..', '.release', 'Plugins', '.git'))) {
    checkout = fs.realpathSync(path.resolve(PLUGIN_ROOT, '..', '.release', 'Plugins'))
  }
  if (!checkout) throw new Error('未找到 monorepo 检出目录，请通过 --checkout <目录> 指定（包含插件子目录的 Git 仓库根目录）')
  checkout = fs.realpathSync(checkout)
  const runGit = makeGitRunner(checkout, options)
  const topLevel = runGit(['rev-parse', '--show-toplevel'])
  if (path.resolve(topLevel) !== path.resolve(checkout)) {
    throw new Error('--checkout 必须是 Git 仓库根目录：' + checkout + '（实际根 ' + topLevel + '）')
  }

  let syncFrom = options.syncFrom !== undefined ? options.syncFrom : (env.CONFLUENCE_RELEASE_SYNC_FROM || '')
  if (options.syncFrom === undefined && !env.CONFLUENCE_RELEASE_SYNC_FROM) {
    if (!isInsideDir(PLUGIN_ROOT, path.join(checkout, packageDir))) {
      if (fs.existsSync(path.join(PLUGIN_ROOT, 'package.json'))) syncFrom = PLUGIN_ROOT
    }
  }

  const legacyDirAbs = path.join(checkout, D.legacyPackageDir)
  const pkgDirAbs = path.join(checkout, packageDir)
  const legacyExistedAtStart = fs.existsSync(path.join(legacyDirAbs, 'package.json'))

  const doSync = () => {
    if (!syncFrom || dryRun) return
    const srcAbs = path.resolve(syncFrom)
    if (!fs.existsSync(path.join(srcAbs, 'package.json'))) throw new Error('--sync-from 目录缺少 package.json：' + srcAbs)
    if (!fs.existsSync(pkgDirAbs) && fs.existsSync(legacyDirAbs)) {
      fs.renameSync(legacyDirAbs, pkgDirAbs)
    }
    mirrorPluginDirectory(srcAbs, pkgDirAbs)
  }

  if (!options.noFetch) {
    runGit(['fetch', remote, branch], { allowFail: true })
    runGit(['fetch', remote, '--tags'], { allowFail: true })
  }
  const remoteBranchRef = remote + '/' + branch
  const hasRemoteBranch = runGit(['rev-parse', '--verify', remoteBranchRef], { allowFail: true }).status === 0

  if (!dryRun && !options.noFetch && hasRemoteBranch) {
    const currentBranch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']).trim()
    if (currentBranch !== branch) {
      const co = runGit(['checkout', branch], { allowFail: true })
      if (co.status !== 0) runGit(['checkout', '-b', branch, '--track', remoteBranchRef])
    }
    const localHead = runGit(['rev-parse', 'HEAD']).trim()
    const remoteHead = runGit(['rev-parse', remoteBranchRef]).trim()
    if (localHead !== remoteHead) {
      const ff = runGit(['merge', '--ff-only', remoteBranchRef], { allowFail: true })
      if (ff.status !== 0 && !noPush) {
        throw new Error('本地 ' + branch + ' 分支与远端 ' + remoteBranchRef + ' 分叉，请先手动 pull/rebase 后再运行发布脚本（未做任何提交）。')
      }
    }
  }
  doSync()

  const legacyMovedNow = legacyExistedAtStart && !fs.existsSync(legacyDirAbs) && fs.existsSync(pkgDirAbs)
  if (!fs.existsSync(pkgDirAbs) && fs.existsSync(legacyDirAbs)) {
    fs.renameSync(legacyDirAbs, pkgDirAbs)
  }

  const indexFileName = options.indexFileName || D.indexFileName
  const indexPath = path.join(checkout, indexFileName)
  const readJsonSafe = (p) => {
    try { return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null } catch { return null }
  }
  const existingIndex = readJsonSafe(indexPath)

  const publishedVersions = new Set()
  if (existingIndex && Array.isArray(existingIndex.plugins)) {
    const p = existingIndex.plugins.find(item => item && item.name === packageName)
    if (p && Array.isArray(p.versions)) for (const v of p.versions) if (v && isSemver(v.version)) publishedVersions.add(v.version)
  }
  const lsTagsRemote = runGit(['ls-remote', '--tags', remote, 'refs/tags/' + tagPrefix + '*'], { allowFail: true }).stdout || ''
  const remoteTagRefs = new Set()
  for (const line of lsTagsRemote.split(/\r?\n/).filter(Boolean)) {
    const ref = (line.split(/\s+/)[1] || '').replace(/\^\{\}$/, '')
    if (ref.startsWith('refs/tags/')) {
      remoteTagRefs.add(ref)
      const v = ref.slice('refs/tags/'.length + tagPrefix.length)
      if (isSemver(v)) publishedVersions.add(v)
    }
  }
  const lsTagsLocal = runGit(['tag', '--list', tagPrefix + '*'], { allowFail: true }).stdout || ''
  for (const t of lsTagsLocal.split(/\r?\n/)) {
    const trimmed = t.trim()
    const v = trimmed.slice(tagPrefix.length)
    if (trimmed.startsWith(tagPrefix) && isSemver(v)) publishedVersions.add(v)
  }
  const latestPublishedVersion = maxSemver(Array.from(publishedVersions))

  let tmpWorkRoot = ''
  let pluginWorkDir = pkgDirAbs
  if (dryRun) {
    tmpWorkRoot = fs.mkdtempSync(path.join(tempBaseDir(), 'confluence-dryrun-'))
    const srcForCopy = fs.existsSync(path.join(pkgDirAbs, 'package.json')) ? pkgDirAbs : legacyDirAbs
    const mirrorSrc = syncFrom ? path.resolve(syncFrom) : srcForCopy
    pluginWorkDir = path.join(tmpWorkRoot, packageDir)
    mirrorPluginDirectory(mirrorSrc, pluginWorkDir)
  }

  const pkgPath = path.join(pluginWorkDir, 'package.json')
  if (!fs.existsSync(pkgPath)) throw new Error('插件目录缺少 package.json：' + pluginWorkDir)
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
  const originalVersion = pkg.version
  if (pkg.name !== packageName) throw new Error('package.json 的 name 应为 ' + packageName + '，实际为 ' + pkg.name)

  const headCommitText = runGit(['log', '-1', '--pretty=%B'], { allowFail: true }).stdout || ''
  const commitText = options.commitMessage !== undefined ? String(options.commitMessage) : (env.COMMIT_MESSAGE || headCommitText)
  const bump = options.bump || env.CONFLUENCE_RELEASE_BUMP || 'auto'
  let version
  if (options.version) {
    if (!isSemver(String(options.version).trim())) throw new Error('--version 不是合法 SemVer：' + options.version)
    version = String(options.version).trim()
  } else {
    version = computeReleaseVersion({
      currentVersion: pkg.version,
      latestPublishedVersion,
      bump,
      commitText,
    })
  }
  const tag = tagFor(version)
  if (publishedVersions.has(version) || remoteTagRefs.has('refs/tags/' + tag) || lsTagsLocal.split(/\r?\n/).map(s => s.trim()).includes(tag)) {
    throw new Error('版本 v' + version + ' 已发布过（tag ' + tag + ' 已存在或已在索引中）。请先升级 package.json 版本号、使用 --bump patch 或 --version 指定新版本。')
  }

  if (pkg.version !== version) {
    pkg.version = version
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8')
  }

  runProcess(process.execPath, [path.join(pluginWorkDir, 'scripts', 'build-client.mjs')], { cwd: pluginWorkDir })
  const clientJs = fs.readFileSync(path.join(pluginWorkDir, 'client.js'), 'utf8')
  if (!clientJs.includes(packageName)) throw new Error('构建产物 client.js 中未找到插件 ID ' + packageName)

  if (!options.skipChecks) {
    runProcess(process.execPath, [path.join(pluginWorkDir, 'scripts', 'check.mjs'), '--fast'], { cwd: pluginWorkDir })
  }

  const packOutDir = fs.mkdtempSync(path.join(tempBaseDir(), 'confluence-pack-'))
  const npmArgs = ['pack', '--ignore-scripts', '--json', '--pack-destination', packOutDir]
  const npmCli = resolveNpmCli()
  const packRes = npmCli
    ? runProcess(process.execPath, [npmCli].concat(npmArgs), { cwd: pluginWorkDir })
    : runProcess(process.platform === 'win32' ? 'npm.cmd' : 'npm', npmArgs, { cwd: pluginWorkDir, shell: process.platform === 'win32' })
  const firstBracket = packRes.stdout.indexOf('[')
  const lastBracket = packRes.stdout.lastIndexOf(']')
  if (firstBracket < 0 || lastBracket <= firstBracket) throw new Error('npm pack 未返回 JSON：' + packRes.stdout.slice(0, 500))
  const packInfo = JSON.parse(packRes.stdout.slice(firstBracket, lastBracket + 1))[0]
  const packedPaths = (packInfo.files || []).map(f => String(f.path).replace(/\\/g, '/')).sort()
  if (!packedPaths.includes('package.json') || !packedPaths.includes('client.js')) {
    throw new Error('npm pack 产物缺少关键文件（package.json / client.js）：' + packedPaths.join(', '))
  }
  let srcTgz = path.join(packOutDir, String(packInfo.filename || ''))
  if (!fs.existsSync(srcTgz)) {
    const candidates = fs.readdirSync(packOutDir).filter(f => f.endsWith('.tgz'))
    if (candidates.length === 1) srcTgz = path.join(packOutDir, candidates[0])
  }
  if (!fs.existsSync(srcTgz)) throw new Error('未找到打包生成的 .tgz：' + packOutDir)
  const expectedTgzName = packageName + '-' + version + '.tgz'
  const expectedZipName = packageName + '-' + version + '.zip'
  const tgzBytes = fs.readFileSync(srcTgz)
  const zipBytes = createZipBuffer(packedPaths.map(rel => ({
    name: packageDir + '/' + rel,
    data: fs.readFileSync(path.join(pluginWorkDir, rel.split('/').join(path.sep))),
  })))
  const tgzSha = sha256Hex(tgzBytes)
  const zipSha = sha256Hex(zipBytes)

  const buildNotesFor = (commitSha) => {
    if (options.notes && String(options.notes).trim()) return String(options.notes).trim()
    if (options.notesFile && fs.existsSync(options.notesFile)) return fs.readFileSync(options.notesFile, 'utf8').trim()
    if (env.CONFLUENCE_RELEASE_NOTES && env.CONFLUENCE_RELEASE_NOTES.trim()) return env.CONFLUENCE_RELEASE_NOTES.trim()
    return generateReleaseNotes(runGit, { fromRef: latestPublishedVersion ? tagFor(latestPublishedVersion) : '', version, commit: commitSha })
  }

  if (dryRun) {
    const tgzPathOut = path.join(packOutDir, expectedTgzName)
    const zipPathOut = path.join(packOutDir, expectedZipName)
    fs.writeFileSync(tgzPathOut, tgzBytes)
    fs.writeFileSync(zipPathOut, zipBytes)
    const entry = buildPluginMarketEntry({ pkg, commit: '0'.repeat(40), publishTimestamp: Math.floor(Date.now() / 1000), repo, packageDir })
    const previewIndex = mergeMarketIndex(existingIndex, entry)
    validateMarketIndexBasics(previewIndex)
    return {
      ok: true, dryRun: true, pushed: false,
      originalVersion, latestPublishedVersion, version, tag, repo,
      tgzPath: tgzPathOut, zipPath: zipPathOut,
      tgzSha256: tgzSha, zipSha256: zipSha,
      packedFileCount: packedPaths.length,
      notes: buildNotesFor('0'.repeat(40)),
      previewIndex,
    }
  }

  const releasesDir = path.join(checkout, options.releasesDirName || D.releasesDirName)
  fs.mkdirSync(releasesDir, { recursive: true })
  const relTgzAbs = path.join(releasesDir, expectedTgzName)
  const relZipAbs = path.join(releasesDir, expectedZipName)
  fs.writeFileSync(relTgzAbs, tgzBytes)
  fs.writeFileSync(relZipAbs, zipBytes)
  const sumsPath = path.join(releasesDir, 'SHA256SUMS.txt')
  let sumsText = fs.existsSync(sumsPath) ? fs.readFileSync(sumsPath, 'utf8') : ''
  sumsText = upsertSha256Sums(sumsText, expectedTgzName, tgzSha)
  sumsText = upsertSha256Sums(sumsText, expectedZipName, zipSha)
  fs.writeFileSync(sumsPath, sumsText, 'utf8')

  const readmePath = path.join(checkout, 'README.md')
  if (fs.existsSync(readmePath)) {
    fs.writeFileSync(readmePath, updateMonorepoReadme(fs.readFileSync(readmePath, 'utf8'), { version, packageDir, repo }), 'utf8')
  }
  const workflowRel = options.installWorkflow === false ? null : installWorkflowFile(checkout)

  const relDirPosix = options.releasesDirName || D.releasesDirName
  const stagePaths = [
    packageDir,
    relDirPosix + '/' + expectedTgzName,
    relDirPosix + '/' + expectedZipName,
    relDirPosix + '/SHA256SUMS.txt',
  ]
  if (legacyMovedNow || legacyExistedAtStart) stagePaths.push(D.legacyPackageDir)
  if (fs.existsSync(readmePath)) stagePaths.push('README.md')
  if (workflowRel) stagePaths.push(workflowRel)
  // git add is all-or-nothing across pathspecs: drop paths that match neither worktree nor index/HEAD
  // (e.g. legacy folder already removed on disk). Never leave partial staging on unmatched paths.
  const addablePaths = stagePaths.filter((p) => {
    if (fs.existsSync(path.join(checkout, p))) return true
    const inIndex = gitOrEmpty(runGit, ['ls-files', '-z', '--', p])
    if (inIndex.length > 0) return true
    const inHead = gitOrEmpty(runGit, ['ls-tree', '-r', '--name-only', 'HEAD', '--', p])
    return inHead.length > 0
  })
  runGit(['add', '-A', '--'].concat(addablePaths))

  const allowed = [packageDir + '/', D.legacyPackageDir + '/', relDirPosix + '/']
  const stagedFiles = runGit(['diff', '--cached', '--name-only']).split(/\r?\n/).filter(Boolean)
  for (const f of stagedFiles) {
    const ok = allowed.some(p => f.startsWith(p)) || f === 'README.md' || f === workflowRel
    if (!ok) runGit(['reset', '-q', 'HEAD', '--', f])
  }
  if (runGit(['diff', '--cached', '--name-only']).trim() === '') {
    throw new Error('没有可提交的发布改动（版本、文件和索引均已与 HEAD 一致）')
  }

  runGit(gitCommitArgs(runGit, 'chore(confluence-hub): release v' + version + ' [skip ci]'))
  let commitA = runGit(['rev-parse', 'HEAD']).trim().toLowerCase()

  const writeMarketIndexCommit = (commitSha, amend) => {
    const ts = Number(runGit(['show', '-s', '--format=%ct', commitSha]).trim()) || Math.floor(Date.now() / 1000)
    const curIndex = readJsonSafe(indexPath)
    const entry = buildPluginMarketEntry({ pkg, commit: commitSha, publishTimestamp: ts, repo, packageDir })
    const doc = mergeMarketIndex(curIndex, entry)
    validateMarketIndexBasics(doc)
    fs.writeFileSync(indexPath, JSON.stringify(doc, null, 2) + '\n', 'utf8')
    runGit(['add', '--', indexFileName])
    if (amend) {
      const full = gitCommitArgs(runGit, '')
      const cFlags = full.slice(0, full.indexOf('commit'))
      runGit(cFlags.concat(['commit', '--amend', '--no-verify', '--no-edit']))
    } else {
      runGit(gitCommitArgs(runGit, 'chore(market): publish confluence-hub v' + version + ' [skip ci]'))
    }
    return runGit(['rev-parse', 'HEAD']).trim().toLowerCase()
  }

  let commitB = writeMarketIndexCommit(commitA, false)
  let pushed = false

  if (!noPush) {
    const maxAttempts = 4
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const pushRes = runGit(['push', remote, 'HEAD:' + branch], { allowFail: true })
      if (pushRes.status === 0) {
        pushed = true
        break
      }
      if (attempt === maxAttempts) {
        throw new Error('git push 多次失败（已重试 ' + maxAttempts + ' 次，未创建 GitHub Release）：\n' + (pushRes.stderr || pushRes.stdout))
      }
      runGit(['fetch', remote, branch])
      const rebase = runGit(['rebase', '--autostash', remoteBranchRef], { allowFail: true })
      if (rebase.status !== 0) {
        runGit(['rebase', '--abort'], { allowFail: true })
        throw new Error('推送冲突且自动 rebase 失败（已回滚 rebase，未创建 Release）：' + (rebase.stderr || rebase.stdout))
      }
      commitA = runGit(['rev-parse', 'HEAD~1']).trim().toLowerCase()
      commitB = writeMarketIndexCommit(commitA, true)
    }
  }

  if (!noPush) {
    runGit(['fetch', remote, branch])
    const anc = runGit(['merge-base', '--is-ancestor', commitA, 'FETCH_HEAD'], { allowFail: true })
    if (anc.status !== 0) throw new Error('安全校验失败：提交 ' + commitA + ' 不在远端 ' + branch + ' 分支历史中，已中止创建 Release 标签')
  }

  const releaseUrlDefault = 'https://github.com/' + repo + '/releases/tag/' + tag
  let releaseInfo = null
  const notesFinal = buildNotesFor(commitA)
  if (!skipGithubRelease) {
    releaseInfo = deps.createGithubRelease
      ? await deps.createGithubRelease({ repo, tag, commit: commitA, title: '汇流中枢 v' + version, notes: notesFinal, tgzPath: relTgzAbs, zipPath: relZipAbs, apiBase: options.apiBase, token: options.token })
      : await createGitHubRelease({
        repo, tag, commit: commitA, title: '汇流中枢 v' + version, notes: notesFinal,
        tgzPath: relTgzAbs, zipPath: relZipAbs, apiBase: options.apiBase, token: options.token, ghBin: options.ghBin,
      }, deps)
    const lsTag = runGit(['ls-remote', remote, 'refs/tags/' + tag, 'refs/tags/' + tag + '^{}'], { allowFail: true }).stdout
    const tagSha = parseRemoteTagSha(lsTag)
    if (!tagSha) throw new Error('Release 已请求创建，但在远端未查到 tag ' + tag + '，请手动核对：' + releaseUrlDefault)
    if (tagSha !== commitA) throw new Error('Release tag ' + tag + ' 指向 ' + tagSha + '，与预期发布提交 ' + commitA + ' 不一致！')
  }

  return {
    ok: true,
    dryRun: false,
    pushed,
    originalVersion,
    latestPublishedVersion,
    version,
    tag,
    repo,
    commit: commitA,
    indexCommit: commitB,
    tgzPath: relTgzAbs,
    zipPath: relZipAbs,
    tgzSha256: tgzSha,
    zipSha256: zipSha,
    packedFileCount: packedPaths.length,
    notes: notesFinal,
    release: releaseInfo,
    releaseUrl: (releaseInfo && releaseInfo.releaseUrl) || releaseUrlDefault,
  }
}

export function parseCliArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    const next = () => {
      if (i + 1 >= argv.length) throw new Error('参数缺少值：' + a)
      i += 1
      return argv[i]
    }
    if (a === '--checkout') out.checkout = next()
    else if (a === '--sync-from') out.syncFrom = next()
    else if (a === '--bump') out.bump = next()
    else if (a === '--version' || a === '-v') out.version = next()
    else if (a === '--repo') out.repo = next()
    else if (a === '--branch') out.branch = next()
    else if (a === '--notes') out.notes = next()
    else if (a === '--notes-file') out.notesFile = next()
    else if (a === '--api-base') out.apiBase = next()
    else if (a === '--dry-run') out.dryRun = true
    else if (a === '--no-push') out.noPush = true
    else if (a === '--skip-checks') out.skipChecks = true
    else if (a === '--skip-github-release') out.skipGithubRelease = true
    else if (a === '--no-fetch') out.noFetch = true
    else if (a === '--no-workflow') out.installWorkflow = false
    else if (a === '--help' || a === '-h') out.help = true
    else throw new Error('未知参数：' + a)
  }
  return out
}

const HELP_TEXT = [
  '汇流中枢 GitHub 发布脚本',
  '',
  '用法：node scripts/release-github.mjs [选项]',
  '  --checkout <dir>     monorepo Git 根目录（默认自动查找，或本机 ../.release/Plugins）',
  '  --sync-from <dir>    先将本地开发目录中的插件源码镜像同步到 monorepo 插件子目录',
  '  --sync-from ""       不做目录同步，直接发布 monorepo 内已有代码（CI 默认走这里）',
  '  --bump <mode>        auto（默认：已手动升版本则沿用，否则 patch）| patch | minor | major | none',
  '  --version <x.y.z>    指定精确发布版本号',
  '  --notes <text>       指定 Release 更新说明（默认根据上次 tag 后的提交自动生成）',
  '  --notes-file <path>  从文件读取更新说明',
  '  --skip-checks        跳过 check.mjs --fast（仍执行 build-client.mjs）',
  '  --dry-run            仅在临时目录构建、自检、打包并预览索引，不改动检出仓库',
  '  --no-push            在检出仓库完成提交，但不推送也不创建 GitHub Release',
  '  --repo <owner/repo>  GitHub 仓库（默认 scyolo/Plugins）',
  '',
].join('\n')

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2))
    if (opts.help) {
      process.stdout.write(HELP_TEXT)
      process.exit(0)
    }
    const result = await runRelease(opts)
    process.stdout.write(JSON.stringify({
      ok: result.ok, dryRun: result.dryRun, pushed: result.pushed,
      originalVersion: result.originalVersion, version: result.version, tag: result.tag,
      commit: result.commit, indexCommit: result.indexCommit, releaseUrl: result.releaseUrl,
      tgzPath: result.tgzPath, zipPath: result.zipPath,
    }, null, 2) + '\n')
  } catch (err) {
    process.stderr.write('\n发布失败：' + (err && err.message ? err.message : String(err)) + '\n')
    process.exit(1)
  }
}
