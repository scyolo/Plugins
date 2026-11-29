// CSS cascade check for filled buttons.
//
// The white label kept losing to a form-control reset because that reset selector
// carried an element qualifier and outranked the single-class button rule. Rather
// than eyeballing the stylesheet, compute which `color` declaration actually wins
// for a primary button and assert it resolves to the white on-fill token.
//
// Run: node scripts/css-cascade-check.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const cssFile = path.resolve(here, '..', 'src', 'client', '02-css.js')
const source = fs.readFileSync(cssFile, 'utf8')

// Pull the template-literal body out of the module.
const open = source.indexOf('const CSS = `')
const close = source.lastIndexOf('`')
if (open < 0 || close <= open) {
  console.error('could not locate the CSS template literal')
  process.exit(1)
}
const css = source.slice(open + 'const CSS = `'.length, close)

// Strip comments so their text cannot be mistaken for rules.
const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '')

/** Split a selector list on top-level commas, ignoring commas inside (). */
function splitSelectors(text) {
  const out = []
  let depth = 0
  let current = ''
  for (const ch of text) {
    if (ch === '(') depth += 1
    else if (ch === ')') depth = Math.max(0, depth - 1)
    if (ch === ',' && depth === 0) {
      if (current.trim()) out.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) out.push(current.trim())
  return out
}

const rules = []
let order = 0
for (const match of cleaned.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const selectorText = match[1].trim()
  const body = match[2]
  if (!selectorText || selectorText.startsWith('@')) continue
  for (const selector of splitSelectors(selectorText)) {
    rules.push({ selector, body, order: order++ })
  }
}

/** Specificity of one selector: [ids, classes, elements]; :where() counts as 0. */
function specificity(selector) {
  let ids = 0
  let classes = 0
  let elements = 0

  // Remove :where(...) groups entirely — they contribute nothing.
  let work = selector.replace(/:where\([^)]*\)/g, ' ')
  // Pseudo-classes / attribute selectors count as classes.
  work = work.replace(/::?[a-z-]+(\([^)]*\))?/gi, token => {
    if (/^::/.test(token)) { elements += 1; return ' ' }
    classes += 1
    return ' '
  })
  for (const id of work.match(/#[\w-]+/g) || []) { ids += 1 }
  work = work.replace(/#[\w-]+/g, ' ')
  for (const cls of work.match(/\.[\w-]+/g) || []) { classes += 1 }
  work = work.replace(/\.[\w-]+/g, ' ')
  for (const attr of work.match(/\[[^\]]*\]/g) || []) { classes += 1 }
  work = work.replace(/\[[^\]]*\]/g, ' ')
  for (const el of work.match(/(^|[\s>+~])[a-z][\w-]*/gi) || []) { elements += 1 }

  return [ids, classes, elements]
}

function compare(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a.spec[i] !== b.spec[i]) return a.spec[i] - b.spec[i]
  }
  return a.order - b.order
}

/** Does this selector plausibly match the synthetic element we are testing? */
function matches(selector, target) {
  const parts = selector.trim().split(/\s+/)
  const last = parts[parts.length - 1]
  if (!last) return false

  // The final compound must describe `<button class="wbx-btn wbx-btn--primary">`.
  const tagOk = !/^[a-z]/i.test(last) || /^button$/i.test(last.match(/^[a-z][\w-]*/i)?.[0] || '')
  if (!tagOk) return false
  const simple = last.replace(/^[a-z][\w-]*/i, '')
  const classes = (simple.match(/\.[\w-]+/g) || []).map(t => t.slice(1))
  // An attribute selector only matches when the synthetic element carries that
  // attribute; a primary button has none unless the target declares them.
  const attrs = simple.match(/\[[^\]]*\]/g) || []
  const attributes = target.attributes || {}
  for (const attr of attrs) {
    const name = attr.slice(1, -1).split(/[~|^$*]?=/)[0].trim()
    if (!(name in attributes)) return false
  }
  const whereGroups = simple.match(/:where\([^)]*\)/g) || []
  const whereOk = whereGroups.every(group => /\bbutton\b/.test(group))
  if (!whereOk) return false
  for (const cls of classes) {
    if (!target.classes.includes(cls)) return false
  }
  // Any ancestor compound must be satisfied by the container we are inside.
  const ancestors = parts.slice(0, -1)
  for (const ancestor of ancestors) {
    if (/\[[^\]]*\]/.test(ancestor)) return false
    const ancestorClasses = (ancestor.match(/\.[\w-]+/g) || []).map(t => t.slice(1))
    const ok = ancestorClasses.every(cls => target.ancestorClasses.includes(cls))
    if (!ok) return false
  }
  return true
}

function winnerFor(target) {
  const declarations = []
  for (const rule of rules) {
    if (!matches(rule.selector, target)) continue
    const colorMatch = rule.body.match(/(?:^|;)\s*color\s*:\s*([^;]+)/)
    if (!colorMatch) continue
    declarations.push({ rule, value: colorMatch[1].trim(), spec: specificity(rule.selector) })
  }
  if (declarations.length === 0) return null
  declarations.sort(compare)
  const winner = declarations[declarations.length - 1]
  return { winner, declarations }
}

const problems = []
const target = {
  ancestorClasses: ['wbx-page'],
  classes: ['wbx-btn', 'wbx-btn--primary'],
}
const result = winnerFor(target)
if (!result) {
  problems.push('no color declaration matched a primary button')
} else {
  const { winner, declarations } = result
  const value = winner.value
  console.log(`  胜出的规则: ${winner.rule.selector}  (specificity ${winner.spec.join(',')}, order ${winner.rule.order})`)
  console.log(`  color: ${value}`)
  console.log(`  参与竞争的规则: ${declarations.length} 条`)
  if (!value.includes('--wbx-on-fill')) {
    problems.push(`primary button colour resolves to "${value}", not the white on-fill token`)
  }
}

// And the token really is white in both theme blocks.
const onFillValues = [...cleaned.matchAll(/--wbx-on-fill\s*:\s*([^;}\s]+)/g)].map(m => m[1].toLowerCase())
if (onFillValues.length < 2) problems.push('--wbx-on-fill is missing from one of the theme blocks')
for (const value of onFillValues) {
  if (value !== '#ffffff' && value !== '#fff') problems.push(`--wbx-on-fill is ${value}`)
}
console.log(`  --wbx-on-fill 声明值: ${onFillValues.join(' / ')}`)

if (problems.length === 0) {
  console.log('\nRESULT: 主按钮最终生效的文字颜色为白色')
  process.exit(0)
}
console.log('\nRESULT: FAILED')
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)
