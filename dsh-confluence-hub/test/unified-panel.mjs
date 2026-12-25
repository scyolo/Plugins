// Check the actual DSH registration and service boundary without a running profile.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const slots = new Map()
const requests = []
const rpcMethods = []
const state = []
let cursor = 0
let plugin
const React = {
  createElement(type, props, ...children) { return { type, props: { ...props, children } } },
  useRef(current) { return { current } },
  useCallback(callback) { return callback },
  useEffect() {},
  useState(initial) {
    const index = cursor++
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial
    return [state[index], next => { state[index] = typeof next === 'function' ? next(state[index]) : next }]
  },
}
const window = {
  __ModuleLoader__: {
    load(module) {
      assert.equal(module.id, 'dsh-confluence-hub')
      plugin = module.factory(name => {
        assert.equal(name, 'react')
        return React
      })
    },
  },
}
vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
  window, AbortController, setTimeout, clearTimeout,
  fetch: path => { requests.push(path); throw new Error('unexpected request') },
})
const ctx = {
  connection: { rpc: {
    async call(path, name, request) {
      rpcMethods.push({ path, name, method: request.method })
      return { ok: true, value: { statuses: {} } }
    },
  } },
  slots: {
    inject(name, register) { register() },
    register(meta, entry) { slots.set(meta.name, { meta, entry }) },
  },
}
plugin.apply(ctx)
assert.equal(slots.size, 7)

assert.equal(slots.get('conversation.input.left').meta.id, 'workbuddy-codearts-credits')
assert.equal(slots.get('conversation.composer.dock').meta.id, 'workbuddy-codearts-model')
const sidebar = slots.get('sidebar.panellist').meta
assert.equal(sidebar.id, 'dsh-confluence-hub')
assert.equal(sidebar.label, '汇流中枢')
assert.equal(slots.get('main').meta.key, sidebar.id)

// Render the shell only. The gateway stays offline and effects are suspended.
const main = slots.get('main').entry({})
function render() {
  cursor = 0
  const tree = main.type(main.props)
  const buttons = []
  let body
  function visit(node) {
    if (!node?.props) return
    if (node.type?.name === 'ChannelPicker') return visit(node.type(node.props))
    if (node.type === 'button') buttons.push(node.props)
    if (node.props.role === 'tabpanel') body = node.props.children[0]
    for (const child of node.props.children.flat()) visit(child)
  }
  visit(tree)
  const tabs = buttons.filter(button => button.role === 'tab')
  return {
    body, tabs,
    select(id) {
      const match = buttons.find(button => button['data-source'] === id)
      if (match) return match.onClick()
      buttons.find(button => button.className === 'wbx-more').onClick()
      render().selectVisible(id)
    },
    selectVisible(id) { buttons.find(button => button['data-source'] === id).onClick() },
    open(label) {
      const tab = tabs.find(button => button.children[0] === label)
      assert.ok(tab && !tab.disabled, label)
      tab.onClick()
    },
  }
}
assert.equal(render().tabs.length, 8)
assert.equal(render().tabs.find(tab => tab.children[0] === '账号').disabled, true)
render().open('设置')
assert.equal(render().body.type.name, 'SettingsModule')
render().select('codearts')
assert.equal(render().tabs.length, 8)
for (const tab of render().tabs) {
  render().open(tab.children[0])
  assert.equal(render().body.type.name, 'CodeArtsModule')
  assert.equal(render().body.props.tab, tab.key)
}
for (const id of ['lobsterai', 'qoder', 'qodercn', 'trae', 'cline', 'loomy', 'raccoon', 'minimax', 'minimaxintl', 'zcode', 'gemini']) {
  render().select(id)
  assert.equal(render().body.props.tab, 'overview')
  const tabs = render().tabs
  const labels = tabs.map(tab => tab.children[0])
  for (const label of ['总览', '账号', '模型', '用量', '额度']) assert.ok(labels.includes(label), id + ' ' + label)
  for (const tab of tabs.filter(item => item.key !== 'clients')) {
    render().open(tab.children[0])
    assert.equal(render().body.type.name, 'ChannelWorkspace')
    assert.equal(render().body.props.tab, tab.key)
    assert.equal(render().body.props.channel.id, id)
    assert.equal(render().body.props.directory.transport, ctx.connection.rpc)
  }
}
render().open('本机客户端')
assert.equal(render().body.props.provider, 'gemini')
for (const id of ['codex', 'claude', 'api']) {
  render().select(id)
  assert.equal(render().body.type.name, 'SubscriptionClients')
  assert.equal(render().body.props.provider, id)
}
render().select('github')
assert.equal(render().body.type.name, 'GitHubAccess')
render().select('workbuddy')
assert.equal(render().body.type.name, 'SettingsModule')
assert.deepEqual(requests, [])
assert.equal(slots.get('plugins.detail.badge').meta.id, 'confluence-hub.self-update-badge')
assert.equal(slots.get('plugins.detail.actions').meta.id, 'confluence-hub.self-update-action')
assert.equal(slots.get('plugins.detail.section').meta.id, 'confluence-hub.self-update-section')
// Official plugin manager slots: run after shell navigation and isolate mock hook slots.
const savedHookState = state.slice()
const savedCursor = cursor
for (const slotName of ['plugins.detail.badge', 'plugins.detail.actions', 'plugins.detail.section']) {
  const entry = slots.get(slotName).entry
  cursor = 0
  assert.equal(entry({ subject: { kind: 'bundle', pkg: { name: 'other-plugin' } } }), null, slotName + ' ignores other packages')
  cursor = 0
  if (slotName !== 'plugins.detail.badge') {
    assert.ok(entry({ subject: { kind: 'bundle', pkg: { name: 'dsh-confluence-hub' } } }), slotName + ' renders for this plugin')
  } else {
    // Badge intentionally stays hidden until status reports an available update.
    assert.equal(entry({ subject: { kind: 'bundle', pkg: { name: 'dsh-confluence-hub' } } }), null)
  }
}
state.length = 0
state.push(...savedHookState)
cursor = savedCursor
assert.ok(rpcMethods.length > 0 && rpcMethods.every(call => call.path === '/api' && call.name === 'workbuddy-channels' && call.method === 'provider.status'))
console.log('Unified panel: registration, offline navigation, source context and tab memory passed')
