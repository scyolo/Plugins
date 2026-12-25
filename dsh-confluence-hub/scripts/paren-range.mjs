// Prints the running bracket depth for a line range, to spot a balanced but
// mis-nested expression. Run: node scripts/paren-range.mjs <file> <from> <to>
import fs from 'node:fs'

const [file, fromArg, toArg] = process.argv.slice(2)
if (!file) {
  console.error('usage: node scripts/paren-range.mjs <file> <from> <to>')
  process.exit(2)
}
const from = Number(fromArg) || 1
const to = Number(toArg) || from + 40

const lines = fs.readFileSync(file, 'utf8').split('\n')
let depth = 0

for (let i = 0; i < lines.length; i += 1) {
  const stripped = lines[i]
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``')

  for (const ch of stripped) {
    if (ch === '(' || ch === '[' || ch === '{') depth += 1
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1
  }
  const n = i + 1
  if (n >= from && n <= to) {
    console.log(`${String(n).padStart(4)} [${String(depth).padStart(3)}] ${lines[i]}`)
  }
}
