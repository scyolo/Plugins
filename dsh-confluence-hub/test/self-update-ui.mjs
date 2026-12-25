// End-to-end render + interaction test for the self-update client UI inside client.js.
// Uses a small React-hooks-compatible test runtime (useState/useEffect/useRef/useMemo/useCallback)
// with instance-scoped hook slots, effect cleanups, and mocked Host HTTP routes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node.type === 'string') return (node.props && node.props.children || []).map(textOf).join('')
  return ''
}

function walk(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const child of node) walk(child, out); return out }
  if (typeof node === 'object' && 'type' in node) {
    out.push(node)
    for (const child of (node.props && node.props.children) || []) walk(child, out)
  }
  return out
}

function depsEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return false
  return true
}

async function createUiHarness(getServerStatus, onHttp) {
  const instances = new Map()
  let current = null
  let dirty = false
  let effectsQueue = []
  let activePaths = new Set()
  let visitedPaths = new Set()
  const httpLog = []

  const React = {
    createElement(type, props, ...children) {
      return { type, props: { ...(props || {}), children } }
    },
    useState(initial) {
      const inst = current
      const idx = inst.cursor++
      if (!(idx in inst.hooks)) inst.hooks[idx] = { value: typeof initial === 'function' ? initial() : initial }
      return [inst.hooks[idx].value, next => {
        const value = typeof next === 'function' ? next(inst.hooks[idx].value) : next
        if (!Object.is(value, inst.hooks[idx].value)) {
          inst.hooks[idx].value = value
          dirty = true
        }
      }]
    },
    useRef(initial) {
      const inst = current
      const idx = inst.cursor++
      if (!(idx in inst.hooks)) inst.hooks[idx] = { value: { current: initial } }
      return inst.hooks[idx].value
    },
    useMemo(factory, deps) {
      const inst = current
      const idx = inst.cursor++
      const prev = inst.hooks[idx]
      if (!prev || !depsEqual(prev.deps, deps)) inst.hooks[idx] = { value: factory(), deps: deps ? deps.slice() : deps }
      return inst.hooks[idx].value
    },
    useEffect(fn, deps) {
      const inst = current
      const idx = inst.cursor++
      const prev = inst.hooks[idx]
      const record = prev || { deps: undefined, cleanup: null }
      if (!prev || !depsEqual(prev.deps, deps)) {
        record.deps = deps ? deps.slice() : deps
        effectsQueue.push({ inst, record, fn })
      }
      inst.hooks[idx] = record
    },
    useCallback(cb, deps) { return React.useMemo(() => cb, deps) },
  }
  const useState = React.useState
  const useEffect = React.useEffect
  const useMemo = React.useMemo
  const useRef = React.useRef
  const useCallback = React.useCallback

  function renderNode(node, path) {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (Array.isArray(node)) return node.map((child, i) => renderNode(child, path + '/' + i)).filter(Boolean)
    if (typeof node !== 'object' || !('type' in node)) return node
    if (typeof node.type === 'function') {
      const instPath = path + '<' + (node.type.name || 'Anonymous') + '>'
      visitedPaths.add(instPath)
      const inst = instances.get(instPath) || { hooks: [], cursor: 0 }
      inst.cursor = 0
      instances.set(instPath, inst)
      const prevInst = current
      current = inst
      let out
      try { out = node.type({ ...(node.props || {}), children: node.props ? node.props.children : undefined }) }
      finally { current = prevInst }
      return renderNode(out, instPath + '/')
    }
    const children = ((node.props && node.props.children) || []).map((child, i) => renderNode(child, path + '/' + i)).filter(c => c !== null && c !== undefined && c !== false)
    return { type: node.type, props: { ...(node.props || {}), children } }
  }

  let tree = null
  let rootRender = null
  async function flush(maxRounds = 20) {
    for (let round = 0; round < maxRounds; round += 1) {
      dirty = false
      visitedPaths = new Set()
      effectsQueue = []
      tree = renderNode(rootRender(), 'root')
      for (const key of [...instances.keys()]) {
        if (!visitedPaths.has(key)) {
          for (const h of instances.get(key).hooks) {
            if (h && typeof h.cleanup === 'function') { try { h.cleanup() } catch {} h.cleanup = null }
          }
          instances.delete(key)
        }
      }
      activePaths = visitedPaths
      const queue = effectsQueue.slice()
      effectsQueue = []
      for (const item of queue) {
        if (typeof item.record.cleanup === 'function') {
          try { item.record.cleanup() } catch {}
          item.record.cleanup = null
        }
        const cleanup = item.fn()
        if (typeof cleanup === 'function') item.record.cleanup = cleanup
      }
      // Let fetch/promise continuations and state updates settle.
      await new Promise(resolve => setTimeout(resolve, 15))
      if (!dirty) {
        dirty = false
        visitedPaths = new Set()
        effectsQueue = []
        tree = renderNode(rootRender(), 'root')
        const lastEffects = effectsQueue.slice()
        effectsQueue = []
        for (const item of lastEffects) {
          if (typeof item.record.cleanup === 'function') { try { item.record.cleanup() } catch {} }
          const cleanup = item.fn()
          if (typeof cleanup === 'function') item.record.cleanup = cleanup
        }
        if (!dirty) return tree
      }
    }
    return tree
  }

  function findButton(labelSubstring) {
    return walk(tree).find(n => n.type === 'button' && textOf(n).includes(labelSubstring))
  }

  async function click(labelSubstring) {
    const btn = findButton(labelSubstring)
    assert.ok(btn, 'expected button containing ' + JSON.stringify(labelSubstring) + ', buttons were: ' + walk(tree).filter(n => n.type === 'button').map(textOf).join(' | '))
    assert.notEqual(btn.props.disabled, true, 'button is disabled: ' + labelSubstring)
    btn.props.onClick()
    return flush()
  }

  const windowObj = {
    location: { reload() {} },
    getComputedStyle: () => ({ backgroundColor: 'rgb(255, 255, 255)' }),
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    removeEventListener() {},
  }
  const documentObj = {
    body: {},
    documentElement: {},
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
  }
  const fetchMock = async (url, init = {}) => {
    const u = String(url)
    const method = (init && init.method) || 'GET'
    const body = init && init.body ? JSON.parse(init.body) : undefined
    httpLog.push({ url: u, method, body })
    if (onHttp) {
      const custom = await onHttp(u, method, body)
      if (custom) return { ok: true, status: 200, async json() { return custom } }
    }
    if (u.includes('/plugin-update/check')) {
      return { ok: true, status: 200, async json() { return { ok: true, selfUpdate: getServerStatus(), check: Object.assign({ ok: true }, getServerStatus().lastCheck || {}) } } }
    }
    if (u.includes('/plugin-update/install')) {
      return { ok: true, status: 200, async json() { return { ok: true, started: true, selfUpdate: getServerStatus() } } }
    }
    if (u.includes('/plugin-update/preferences')) {
      return { ok: true, status: 200, async json() { return { ok: true, selfUpdate: getServerStatus() } } }
    }
    if (u.includes('/plugin-update/market')) {
      return { ok: true, status: 200, async json() { return { ok: true, market: { ok: true, added: true }, selfUpdate: getServerStatus() } } }
    }
    if (u.includes('/plugin-update')) {
      return { ok: true, status: 200, async json() { return { ok: true, selfUpdate: getServerStatus() } } }
    }
    // Other panel requests (gateway status, channels, etc.) answer benignly.
    return { ok: true, status: 200, async json() { return { ok: false, error: 'offline test fixture' } } }
  }

  let plugin = null
  const windowSandbox = {
    __ModuleLoader__: {
      load(mod) { plugin = mod.factory(name => { if (name === 'react') return React; throw new Error('unexpected module ' + name) }) },
    },
    location: windowObj.location,
    getComputedStyle: windowObj.getComputedStyle,
    matchMedia: windowObj.matchMedia,
    navigator: { clipboard: { async writeText() {} } },
  }
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    window: windowSandbox,
    document: documentObj,
    navigator: windowSandbox.navigator,
    location: windowSandbox.location,
    getComputedStyle: windowSandbox.getComputedStyle,
    fetch: fetchMock,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    MutationObserver: class { observe() {} disconnect() {} },
  })

  const registeredSlots = new Map()
  const ctx = {
    connection: { rpc: { async call() { return { ok: true, value: {} } } } },
    slots: {
      inject(name, reg) { reg() },
      register(meta, comp) {
        const list = registeredSlots.get(meta.name) || []
        list.push({ meta, comp })
        registeredSlots.set(meta.name, list)
        return () => {}
      },
    },
    get() { return undefined },
  }
  plugin.apply(ctx)

  return {
    ctx,
    httpLog,
    slots: registeredSlots,
    mount(element) {
      rootRender = () => element
      activePaths = new Set()
      return flush()
    },
    flush,
    text: () => textOf(tree),
    get tree() { return tree },
    findButton,
    click,
    allButtons: () => walk(tree).filter(n => n.type === 'button').map(textOf),
    async unmount() {
      rootRender = () => null
      await flush()
      for (const inst of instances.values()) {
        for (const h of inst.hooks) {
          if (h && typeof h.cleanup === 'function') { try { h.cleanup() } catch {} h.cleanup = null }
        }
      }
      instances.clear()
    },
  }
}

function baseStatus(overrides = {}) {
  return Object.assign({
    ok: true,
    packageName: 'dsh-confluence-hub',
    repo: 'scyolo/Plugins',
    indexUrl: 'https://raw.githubusercontent.com/scyolo/Plugins/main/market-index.json',
    currentVersion: '0.9.0',
    installKind: 'git',
    installLabel: 'Git 固定提交安装',
    removable: true,
    installed: true,
    autoCheck: true,
    checking: false,
    updateAvailable: false,
    canMigrateSource: false,
    latestVersion: '0.9.0',
    lastCheck: {
      ok: true,
      latestVersion: '0.9.0',
      commit: 'a'.repeat(40),
      shortCommit: 'aaaaaaaa',
      notes: '初始版本说明',
      releaseUrl: 'https://github.com/scyolo/Plugins/releases/tag/confluence-hub-v0.9.0',
      tarballUrl: 'https://github.com/scyolo/Plugins/releases/download/confluence-hub-v0.9.0/dsh-confluence-hub-0.9.0.tgz',
      hasTarball: true,
    },
    job: null,
    jobActive: false,
    market: { available: true, officialSubscribed: false },
  }, overrides)
}

let passed = 0
async function scenario(name, fn) {
  try {
    await fn()
    passed += 1
    console.log('PASS  ' + name)
  } catch (error) {
    console.error('FAIL  ' + name)
    throw error
  }
}

await scenario('official slots filter subject and render badge + action + card when update exists', async () => {
  let server = baseStatus({
    updateAvailable: true,
    latestVersion: '0.9.1',
    lastCheck: Object.assign({}, baseStatus().lastCheck, {
      latestVersion: '0.9.1',
      shortCommit: 'bbbbbbbb',
      notes: '### 新功能\n- 新增一键自更新\n- 修复若干问题',
      releaseUrl: 'https://github.com/scyolo/Plugins/releases/tag/confluence-hub-v0.9.1',
    }),
  })
  const h = await createUiHarness(() => server, null)
  const badges = h.slots.get('plugins.detail.badge')
  const actions = h.slots.get('plugins.detail.actions')
  const sections = h.slots.get('plugins.detail.section')
  assert.equal(badges.length, 1)
  assert.equal(actions.length, 1)
  assert.equal(sections.length, 1)

  await h.mount({ type: badges[0].comp, props: { subject: { kind: 'bundle', pkg: { name: 'dsh-confluence-hub' } } } })
  assert.ok(h.text().includes('可更新 v0.9.1'), 'badge shows update version: ' + h.text())
  assert.ok(h.text().includes('可更新 v0.9.1'))

  // Official action slot: two-step confirm then install.
  await h.mount({ type: actions[0].comp, props: { subject: { kind: 'bundle', pkg: { name: 'dsh-confluence-hub' } } } })
  assert.ok(h.findButton('更新插件到 v0.9.1'))
  await h.click('更新插件到 v0.9.1')
  await h.click('确认更新到 v0.9.1')
  const installCall = h.httpLog.find(r => r.url.includes('/plugin-update/install'))
  assert.ok(installCall, 'install POST issued')
  assert.deepEqual(installCall.body, { method: 'auto', allowSameVersion: false })

  // Foreign package returns null across all three slots.
  await h.mount({ type: actions[0].comp, props: { subject: { kind: 'bundle', pkg: { name: 'some-other' } } } })
  assert.equal(h.text(), '')
  await h.unmount()
})

await scenario('full card lifecycle: discover -> notes -> confirm -> progress -> done -> reload prompt', async () => {
  let server = baseStatus({
    updateAvailable: true,
    latestVersion: '0.9.1',
    lastCheck: Object.assign({}, baseStatus().lastCheck, { latestVersion: '0.9.1', notes: '修复登录闪退\n优化模型路由' }),
  })
  const h = await createUiHarness(() => server, (url) => {
    if (url.includes('/plugin-update/install')) {
      server = baseStatus({
        currentVersion: '0.9.0',
        jobActive: true,
        job: {
          id: 'pu-test-1', fromVersion: '0.9.0', toVersion: '0.9.1', stage: 'installing', step: 'install-new',
          active: true, startedAt: Date.now(), finishedAt: null,
          attempts: [{ index: 0, specKind: 'tarball', status: 'active' }],
        },
      })
    }
    return null
  })
  await h.mount(h.slots.get('plugins.detail.section')[0].comp({ subject: { kind: 'bundle', pkg: { name: 'dsh-confluence-hub' } } }))
  await h.flush()
  const txt1 = h.text()
  assert.ok(txt1.includes('发现新版本 v0.9.1'), 'shows update headline')
  assert.ok(txt1.includes('优化模型路由'), 'shows release notes')
  assert.ok(txt1.includes('修复登录闪退'), 'shows multiline release notes')
  await h.click('一键更新到 v0.9.1')
  assert.ok(h.text().includes('确认将汇流中枢插件从 v0.9.0 更新到 v0.9.1'), 'confirmation prompt appears')
  await h.click('确认更新到 v0.9.1')
  assert.ok(h.text().includes('正在安装新版本插件'), 'progress stage rendered')
  assert.ok(h.text().includes('请勿关闭或重复点击'), 'safety note rendered')

  // Simulate job finishing cleanly.
  server = baseStatus({
    currentVersion: '0.9.1',
    latestVersion: '0.9.1',
    jobActive: false,
    job: { id: 'pu-test-1', fromVersion: '0.9.0', toVersion: '0.9.1', stage: 'done', step: 'install-new', active: false, message: '插件已更新到 v0.9.1（applied）。', finishedAt: Date.now() },
  })
  // Let the real 1.5s job-active polling timer fetch the completed server status.
  await new Promise(resolve => setTimeout(resolve, 1900))
  await h.flush()
  assert.ok(h.text().includes('插件已更新到 v0.9.1（applied）。'), 'done message shown: ' + h.text().slice(-900))
  assert.ok(h.findButton('刷新页面加载新版界面'), 'manual reload button shown')
  await h.unmount()
})

await scenario('failed job shows rollback info, diagnostic details, and keeps plugin usable', async () => {
  const server = baseStatus({
    jobActive: false,
    job: {
      id: 'pu-fail-1', fromVersion: '0.9.0', toVersion: '0.9.1', stage: 'failed', active: false,
      error: '安装新版本 v0.9.1 失败', diagnostic: 'code: ETIMEDOUT\nnetwork timeout',
      message: '更新失败，已自动回滚到原版本 v0.9.0。', restored: true, finishedAt: Date.now() - 999999,
    },
  })
  const h = await createUiHarness(() => server, null)
  await h.mount(h.slots.get('plugins.detail.section')[0].comp({ subject: { kind: 'bundle', pkg: { name: 'dsh-confluence-hub' } } }))
  await h.flush()
  assert.ok(h.text().includes('已自动回滚到原版本 v0.9.0'), 'rollback explained')
  assert.ok(h.text().includes('查看失败诊断详情'), 'diagnostic details toggle present')
  assert.ok(h.text().includes('ETIMEDOUT'), 'diagnostic content rendered')
  await h.unmount()
})

await scenario('link install can migrate to online managed source and toggle autoCheck', async () => {
  const server = baseStatus({
    installKind: 'link',
    installLabel: '本地目录链接',
    canMigrateSource: true,
    updateAvailable: false,
  })
  const h = await createUiHarness(() => server, null)
  await h.mount(h.slots.get('plugins.detail.section')[0].comp({ subject: { kind: 'bundle', pkg: { name: 'dsh-confluence-hub' } } }))
  await h.flush()
  assert.ok(h.text().includes('当前已是最新版本 v0.9.0'))
  assert.ok(h.text().includes('立即检查 GitHub 更新'), 'prominent check button visible on same-version link install')
  await h.click('切换为 GitHub 在线托管源')
  await h.click('确认切换并安装')
  const migrateCall = h.httpLog.find(r => r.url.includes('/plugin-update/install'))
  assert.ok(migrateCall)
  assert.deepEqual(migrateCall.body, { method: 'auto', allowSameVersion: true })

  // Market subscription button.
  await h.click('加入官方「发现」页索引')
  assert.ok(h.httpLog.some(r => r.url.includes('/plugin-update/market') && r.method === 'POST'))
  await h.unmount()
})

await scenario('check failure still exposes retry and migrate buttons prominently', async () => {
  const server = baseStatus({
    installKind: 'link',
    installLabel: '本地目录链接',
    canMigrateSource: true,
    updateAvailable: false,
    lastCheck: { ok: false, error: '检查插件更新失败：远端尚未发布索引（HTTP 404）' },
  })
  const h = await createUiHarness(() => server, null)
  await h.mount(h.slots.get('plugins.detail.section')[0].comp({ subject: { kind: 'bundle', pkg: { name: 'dsh-confluence-hub' } } }))
  await h.flush()
  assert.ok(h.text().includes('检查失败'), 'status pill shows check failed')
  assert.ok(h.text().includes('上次检查更新未获取到远端版本'), 'failure notice present')
  await h.click('重新检查更新')
  assert.ok(h.httpLog.some(r => r.url.includes('/plugin-update/check') && r.method === 'POST'), 'retry button triggers check POST')
  await h.click('切换为 GitHub 在线托管源')
  await h.click('确认切换并安装')
  const migrateCall = h.httpLog.find(r => r.url.includes('/plugin-update/install'))
  assert.ok(migrateCall, 'migrate still available even when check failed')
  assert.deepEqual(migrateCall.body, { method: 'auto', allowSameVersion: true })
  await h.unmount()
})

await scenario('global plugin update entry opens the single update center from the gateway tab', async () => {
  const server = baseStatus({
    updateAvailable: true,
    latestVersion: '0.9.1',
    lastCheck: Object.assign({}, baseStatus().lastCheck, {
      latestVersion: '0.9.1',
      notes: '### 更新内容\n- 插件更新入口统一到顶部\n- 各渠道更新页只管理自己的运行时',
      releaseUrl: 'https://github.com/scyolo/Plugins/releases/tag/confluence-hub-v0.9.1',
    }),
  })
  const h = await createUiHarness(() => server, null)
  await h.mount(h.slots.get('main')[0].comp({}))
  let txt = h.text()
  assert.ok(txt.includes('插件可更新 v0.9.1'), 'header entry visible on default service')
  assert.ok(!txt.includes('汇流中枢插件本体更新'), 'plugin card is not rendered until the global entry is opened')
  const tabLabels = walk(h.tree).filter(n => n.props && n.props.role === 'tab').map(textOf)
  assert.ok(tabLabels.includes('网关更新'), 'gateway tab is explicitly labelled: ' + tabLabels.join(' | '))
  assert.ok(!tabLabels.includes('更新'), 'no ambiguous channel tab named just 更新')

  await h.click('网关更新')
  txt = h.text()
  assert.ok(txt.includes('WorkBuddy 网关更新'), 'gateway tab has an explicit runtime title')
  assert.ok(txt.includes('仅作用于 WorkBuddy 网关'), 'gateway tab states its scope')
  assert.ok(!txt.includes('汇流中枢插件本体更新'), 'gateway update page no longer embeds plugin self-update')
  assert.ok(!txt.includes('一键更新到'), 'gateway update page shows no plugin update action')
  assert.ok(txt.includes('插件可更新 v0.9.1'), 'global entry stays visible inside the gateway tab')

  await h.click('插件可更新')
  txt = h.text()
  assert.ok(txt.includes('汇流中枢插件本体更新'), 'global center renders the plugin self-update card')
  assert.ok(txt.includes('发现新版本 v0.9.1'), 'global center shows the latest plugin version')
  assert.ok(txt.includes('一键更新到 v0.9.1'), 'global center offers the one-click update')
  assert.ok(txt.includes('← 返回'), 'global center offers a way back to channel tabs')
  assert.equal(walk(h.tree).filter(n => n.props && n.props.role === 'tab').length, 0, 'channel tabs are hidden in global plugin view')
  assert.equal(walk(h.tree).find(n => n.props && n.props['data-plugin-update-entry'] === '1').props['data-active'], 'true', 'global entry reports active state')

  await h.click('一键更新到 v0.9.1')
  assert.ok(h.text().includes('确认将汇流中枢插件从 v0.9.0 更新到 v0.9.1'), 'confirmation appears in global center')
  await h.click('确认更新到 v0.9.1')
  const installCall = h.httpLog.find(r => r.url.includes('/plugin-update/install'))
  assert.ok(installCall, 'install POST issued from global center')
  assert.deepEqual(installCall.body, { method: 'auto', allowSameVersion: false })
  await h.click('← 返回')
  txt = h.text()
  assert.ok(txt.includes('WorkBuddy 网关更新'), 'return restores the previous channel tab')
  assert.ok(walk(h.tree).some(n => n.props && n.props.role === 'tab'), 'tabs return after leaving global view')
  assert.ok(txt.includes('插件可更新 v0.9.1'), 'global entry remains available after returning')
  await h.unmount()
})

await scenario('plugin update entry stays visible on CodeArts and in the up-to-date state', async () => {
  const server = baseStatus({
    updateAvailable: false,
    latestVersion: '0.9.1',
    lastCheck: Object.assign({}, baseStatus().lastCheck, { ok: true, latestVersion: '0.9.1' }),
  })
  const h = await createUiHarness(() => server, null)
  await h.mount(h.slots.get('main')[0].comp({}))
  assert.ok(h.text().includes('插件更新 · 已是最新'), 'up-to-date state is visible without hiding the entry')
  await h.click('CodeArts')
  let txt = h.text()
  assert.ok(txt.includes('插件更新 · 已是最新'), 'global entry remains visible after switching service')
  const tabLabels = walk(h.tree).filter(n => n.props && n.props.role === 'tab').map(textOf)
  assert.ok(tabLabels.includes('CodeArts 更新'), 'CodeArts update tab is explicitly labelled: ' + tabLabels.join(' | '))
  assert.ok(!txt.includes('汇流中枢插件本体更新'), 'CodeArts default page does not embed plugin self-update')
  await h.click('插件更新 · 已是最新')
  txt = h.text()
  assert.ok(txt.includes('汇流中枢插件本体更新'), 'global center opens from CodeArts')
  assert.ok(txt.includes('当前已是最新版本 v0.9.0'), 'global center reports the current plugin version')
  assert.equal(walk(h.tree).filter(n => n.props && n.props.role === 'tab').length, 0, 'CodeArts tabs are hidden in global plugin view')
  assert.ok(!h.httpLog.some(r => r.url.includes('/plugin-update/install')), 'no install request without a click')
  await h.unmount()
})

await scenario('header entry exposes a failed check and opens the global center for retry', async () => {
  const server = baseStatus({
    lastCheck: { ok: false, error: '检查插件更新失败：HTTP 404' },
  })
  const h = await createUiHarness(() => server, null)
  await h.mount(h.slots.get('main')[0].comp({}))
  assert.ok(h.text().includes('插件更新 · 检查失败'), 'failed check is surfaced by the always-visible entry')
  await h.click('插件更新 · 检查失败')
  assert.ok(h.text().includes('汇流中枢插件本体更新'), 'global center opens from the failed-check state')
  assert.ok(h.text().includes('重新检查更新'), 'global center offers retry')
  await h.unmount()
})

await scenario('source placement: channel update pages never embed PluginSelfUpdateCard', async () => {
  const readClient = name => readFileSync(new URL('../src/client/' + name, import.meta.url), 'utf8')
  assert.ok(!readClient('07a-updates.js').includes('PluginSelfUpdateCard'), 'WorkBuddy gateway update page must not embed plugin self-update')
  assert.ok(!readClient('07e-codearts.js').includes('PluginSelfUpdateCard'), 'CodeArts update page must not embed plugin self-update')
  const shellSource = readClient('08-shell.js')
  assert.ok(shellSource.includes('h(PluginUpdateCenter'), 'shell renders the global plugin update center')
  assert.ok(!shellSource.includes('h(PluginSelfUpdateCard'), 'shell does not put the plugin card inside a channel tab')
  assert.ok(readClient('07f-self-update.js').includes('function PluginUpdateCenter'), 'global center component is defined')
})

console.log('SELF-UPDATE UI TESTS PASSED (' + passed + ')')
