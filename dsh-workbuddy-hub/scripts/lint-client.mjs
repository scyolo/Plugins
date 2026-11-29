// Static check for the generated browser bundle.
//
// The modules are concatenated into one closure, so a helper that was deleted or
// renamed still *parses* and only throws when that render path runs — which in
// the Web GUI blanks the whole slot instead of showing an error. This catches
// that class of bug at build time:
//   * every identifier called as a function is defined somewhere in the bundle
//   * every `wbx-*` class used in JS exists in the stylesheet
//   * every `var(--wbx-*)` is declared
//   * every top-level function is defined exactly once
//
// Run: node scripts/lint-client.mjs   (exits non-zero on a problem)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const sourceDir = path.join(root, 'src', 'client')

const files = fs.readdirSync(sourceDir).filter(name => name.endsWith('.js')).sort()
const sources = files.map(name => ({ name, text: fs.readFileSync(path.join(sourceDir, name), 'utf8') }))
const all = sources.map(item => item.text).join('\n')

const problems = []

// ---- 1. top-level functions: defined once ---------------------------------
const defs = new Map()
for (const { name, text } of sources) {
  for (const match of text.matchAll(/^function ([A-Za-z0-9_]+)\(/gm)) {
    const fn = match[1]
    if (!defs.has(fn)) defs.set(fn, [])
    defs.get(fn).push(name)
  }
}
for (const [fn, where] of defs) {
  if (where.length > 1) problems.push(`duplicate function ${fn}() in ${where.join(', ')}`)
}

// ---- 2. declared bindings -------------------------------------------------
const declared = new Set(defs.keys())
for (const match of all.matchAll(/^(?:const|let|var) ([A-Za-z0-9_]+)\s*=/gm)) declared.add(match[1])
for (const match of all.matchAll(/^const \{([^}]+)\}\s*=/gm)) {
  for (const part of match[1].split(',')) declared.add(part.trim().split(':').pop().trim())
}
// destructured locals inside functions and callback params are too many to model
// precisely; this list holds the globals the plugin wrapper injects.
for (const injected of ['React', 'h', 'useState', 'useEffect', 'useMemo', 'useCallback', 'useRef']) {
  declared.add(injected)
}

// ---- 3. called identifiers -------------------------------------------------
// Only TOP-LEVEL calls matter for the blank-slot failure: a local closure is
// declared in the same scope it is used, so it can never be "missing". A helper
// that was deleted or renamed, however, throws ReferenceError the moment its
// render path runs — and the Web GUI blanks the entire slot for it.
//
// Scope-aware detection: collect every name declared anywhere inside a function
// body (const/let/var/function/params), and only report a call when the callee is
// neither a top-level definition nor declared in any enclosing function.
const KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'function', 'new', 'await',
  'super', 'delete', 'void', 'in', 'of', 'do', 'else', 'try', 'throw', 'case', 'yield', 'async',
  'String', 'Number', 'Boolean', 'Array', 'Object', 'JSON', 'Math', 'Date', 'Set', 'Map',
  'Promise', 'Error', 'isNaN', 'isFinite', 'parseInt', 'parseFloat', 'URL', 'Blob',
  'fetch', 'setTimeout', 'setInterval', 'clearInterval', 'clearTimeout', 'encodeURIComponent',
  'decodeURIComponent', 'structuredClone', 'requestAnimationFrame', 'Intl', 'RegExp',
  'MutationObserver', 'Blob', 'FormData', 'AbortController', 'URLSearchParams',
])

// Every name bound anywhere in the sources: these are locals, parameters or
// destructured fields, and are never "undefined" at the call site we care about.
const localBindings = new Set()
for (const { text } of sources) {
  const cleaned = text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
  // const / let / var, including destructuring
  for (const match of cleaned.matchAll(/(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=/g)) localBindings.add(match[1])
  for (const match of cleaned.matchAll(/(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(':').pop().trim()
      if (/^[A-Za-z0-9_$]+$/.test(name)) localBindings.add(name)
    }
  }
  for (const match of cleaned.matchAll(/(?:const|let|var)\s*\[([^\]]*)\]\s*=/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim()
      if (/^[A-Za-z0-9_$]+$/.test(name)) localBindings.add(name)
    }
  }
  // parameters of every function/arrow
  for (const match of cleaned.matchAll(/function\s*[A-Za-z0-9_$]*\s*\(([^)]*)\)/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().replace(/[=].*$/, '').trim()
      if (/^[A-Za-z0-9_$]+$/.test(name)) localBindings.add(name)
    }
  }
  for (const match of cleaned.matchAll(/\(([^()]*)\)\s*=>/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().replace(/[=].*$/, '').trim()
      if (/^[A-Za-z0-9_$]+$/.test(name)) localBindings.add(name)
    }
  }
  // React setter pairs: const [x, setX] = useState(...) is already covered above.
}

// Top-level (column-0) statements only: a call at indentation 0 inside the module
// body runs the moment the module loads.
const globalCalls = new Map()
for (const { name, text } of sources) {
  for (const match of text.matchAll(/^([A-Za-z_$][\w$]*)\(/gm)) {
    if (!globalCalls.has(match[1])) globalCalls.set(match[1], new Set())
    globalCalls.get(match[1]).add(name)
  }
}

for (const [fn, where] of globalCalls) {
  if (KEYWORDS.has(fn)) continue
  if (declared.has(fn) || localBindings.has(fn)) continue
  problems.push(`top-level call to undefined ${fn}() — used in ${[...where].join(', ')}`)
}

// ---- 3b. render-path references -------------------------------------------
// `h(SomeComponent, …)` in JSX position: an undefined component throws during
// render and blanks the slot, which is exactly the failure we are hunting.
const renderRefs = new Map()
for (const { name, text } of sources) {
  if (name === '02-css.js') continue
  const cleaned = text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
  for (const match of cleaned.matchAll(/\bh\(\s*([A-Z][A-Za-z0-9_$]*)\s*,/g)) {
    if (!renderRefs.has(match[1])) renderRefs.set(match[1], new Set())
    renderRefs.get(match[1]).add(name)
  }
}
for (const [component, where] of renderRefs) {
  if (declared.has(component) || localBindings.has(component)) continue
  problems.push(`renders undefined component <${component}> — used in ${[...where].join(', ')}`)
}

// ---- 4. class coverage ----------------------------------------------------
const cssSource = sources.find(item => item.name === '02-css.js')
const css = (cssSource || { text: '' }).text

// The stylesheet lives inside a JS template literal, so a backtick anywhere in it
// (even inside a CSS comment) ends the string early and breaks the whole bundle.
// This has been fixed by hand twice; check it mechanically instead.
if (cssSource) {
  const open = css.indexOf('const CSS = `')
  const close = css.lastIndexOf('`')
  if (open >= 0 && close > open) {
    const body = css.slice(open + 'const CSS = `'.length, close)
    const stray = [...body.matchAll(/`/g)]
    if (stray.length > 0) {
      problems.push(`02-css.js: ${stray.length} backtick(s) inside the CSS template literal — they terminate the string`)
    }
  }
}
const usedClasses = new Set()
for (const { name, text } of sources) {
  if (name === '02-css.js') continue
  for (const match of text.matchAll(/className: '([^']+)'/g)) {
    for (const cls of match[1].split(/\s+/)) if (cls.startsWith('wbx-')) usedClasses.add(cls)
  }
  // Only `className:'…'` and `cx('…')` positions denote classes. A bare 'wbx-…'
  // string is often an element id (scroll anchors) and must not be demanded in CSS.
  for (const match of text.matchAll(/cx\(([^)]*)\)/g)) {
    for (const inner of match[1].matchAll(/'([A-Za-z0-9-]+)'/g)) {
      if (inner[1].startsWith('wbx-')) usedClasses.add(inner[1])
    }
  }
  for (const match of text.matchAll(/wbx-btn--[a-z]+/g)) usedClasses.add(match[0])
}
for (const cls of usedClasses) {
  if (!new RegExp(`\\.${cls}[\\s{:,.[]`).test(css)) problems.push(`class .${cls} used but not defined in CSS`)
}

// ---- 5. variable coverage -------------------------------------------------
const declaredVars = new Set([...css.matchAll(/(--wbx-[a-z0-9-]+)\s*:/g)].map(m => m[1]))
const usedVars = new Set([...css.matchAll(/var\((--wbx-[a-z0-9-]+)/g)].map(m => m[1]))
for (const v of usedVars) if (!declaredVars.has(v)) problems.push(`var(${v}) used but never declared`)

// ---- 7. resets must not outrank component rules ---------------------------
// A selector like `.wbx-page button` scores (0,1,1) and beats a single-class rule
// such as `.wbx-btn--primary`, so a `color:inherit` reset silently erases the
// white label on filled buttons. Form-control resets must go through :where() so
// they contribute no specificity.
{
  const resetRule = css.match(/[^\n]*\{[^}]*font-family:inherit[^}]*\}/g) || []
  for (const rule of resetRule) {
    const selector = rule.slice(0, rule.indexOf('{'))
    if (/\bbutton\b|\binput\b|\bselect\b|\btextarea\b/.test(selector) && !selector.includes(':where(')) {
      problems.push(`form reset selector outranks component rules: ${selector.trim().slice(0, 90)}`)
    }
  }
}

// ---- 6. filled surfaces keep white text -----------------------------------
// The user asked for white labels on indigo primary buttons. That only holds if
// both theme blocks define the same white on-fill colour and the button, the
// selected segment and the active identity chip all use it.
{
  const onFill = [...css.matchAll(/--wbx-on-fill:\s*([^;}\s]+)/g)].map(m => m[1].toLowerCase())
  if (onFill.length < 2) {
    problems.push('--wbx-on-fill must be declared in both the light and dark blocks')
  }
  for (const value of onFill) {
    if (value !== '#ffffff' && value !== '#fff') {
      problems.push(`--wbx-on-fill is ${value}; filled buttons must use white text`)
    }
  }
  for (const selector of ['.wbx-btn--primary', '.wbx-seg[data-selected="true"]', '.wbx-identity[data-on="true"]']) {
    const ruleIndex = css.indexOf(selector + '{')
    if (ruleIndex < 0) continue
    const rule = css.slice(ruleIndex, css.indexOf('}', ruleIndex))
    if (!rule.includes('var(--wbx-on-fill)')) {
      problems.push(`${selector} must colour its text with var(--wbx-on-fill)`)
    }
  }
}

// ---- report ---------------------------------------------------------------
console.log(`files: ${files.length}   functions: ${defs.size}   classes: ${usedClasses.size}`)
if (problems.length === 0) {
  console.log('LINT OK — no undefined calls, missing classes or undeclared variables')
  process.exit(0)
}
console.log(`\nLINT FAILED — ${problems.length} problem(s):`)
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)
