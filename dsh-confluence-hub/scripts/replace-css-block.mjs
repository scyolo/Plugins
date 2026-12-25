// Replace the account-table CSS block by locating its markers, so a long literal
// match is not needed. Run: node scripts/replace-css-block.mjs <file> <startMarker> <endMarker> <newBlockFile>
import fs from 'node:fs'

const [file, startMarker, endMarker, newBlockFile] = process.argv.slice(2)
if (!file || !startMarker || !endMarker || !newBlockFile) {
  console.error('usage: node scripts/replace-css-block.mjs <file> <startMarker> <endMarker> <newBlockFile>')
  process.exit(2)
}

const text = fs.readFileSync(file, 'utf8')
const start = text.indexOf(startMarker)
if (start < 0) {
  console.error(`start marker not found: ${startMarker}`)
  process.exit(1)
}
const end = text.indexOf(endMarker, start)
if (end < 0) {
  console.error(`end marker not found after start: ${endMarker}`)
  process.exit(1)
}

const replacement = fs.readFileSync(newBlockFile, 'utf8')
const next = text.slice(0, start) + replacement + text.slice(end)
fs.writeFileSync(file, next, 'utf8')
console.log(`replaced ${end - start} chars starting at offset ${start}`)
