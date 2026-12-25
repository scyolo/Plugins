// Reports the first line where bracket depth goes negative, plus the final depth.
// Used to locate a hand-writing bracket mistake in a JSX-ish tree.
// Run: node scripts/paren-scan.mjs <file>
import fs from 'node:fs'

const file = process.argv[2]
if (!file) {
  console.error('usage: node scripts/paren-scan.mjs <file>')
  process.exit(2)
}

const lines = fs.readFileSync(file, 'utf8').split('\n')
let depth = 0
let reported = false

for (let i = 0; i < lines.length; i += 1) {
  const stripped = lines[i]
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``')

  const before = depth
  for (const ch of stripped) {
    if (ch === '(' || ch === '[' || ch === '{') depth += 1
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1
  }
  if (depth < 0 && !reported) {
    reported = true
    console.log(`NEGATIVE at line ${i + 1} (depth ${before} -> ${depth})`)
    for (let j = Math.max(0, i - 3); j <= Math.min(i + 2, lines.length - 1); j += 1) {
      console.log(`  ${j + 1}: ${lines[j]}`)
    }
    break
  }
}

console.log(`final depth = ${depth}`)
