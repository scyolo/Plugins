// Concatenates src/client/*.js into the single module `client.js` that the Web
// module loader expects. Each part is plain source with no import/export: the
// wrapper below supplies React, the React element helper, and the return value.
//
// Run: node scripts/build-client.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const sourceDir = path.join(root, 'src', 'client')
const outFile = path.join(root, 'client.js')

const PLUGIN_ID = 'dsh-confluence-hub'

const parts = fs
  .readdirSync(sourceDir)
  .filter(name => name.endsWith('.js'))
  .sort()

if (parts.length === 0) {
  console.error('no source parts found in', sourceDir)
  process.exit(1)
}

const body = parts
  .map(name => {
    const text = fs.readFileSync(path.join(sourceDir, name), 'utf8')
    return `    // ===== src/client/${name} =====\n${text.replace(/\s+$/, '')}\n`
  })
  .join('\n')

const output = `// GENERATED FILE — edit src/client/*.js and run \`node scripts/build-client.mjs\`.
// dsh-confluence-hub — Web (browser) half.
//
// Registers one left-sidebar rail entry whose id also addresses the central
// panel, and renders the panel as ordinary React inside the \`main\` slot: it
// inherits the host theme tokens, locale and layout, and never touches
// document.body or another plugin's DOM.
window.__ModuleLoader__.load({
  id: '${PLUGIN_ID}',
  factory(require) {
    'use strict'
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect
    const useMemo = React.useMemo
    const useCallback = React.useCallback
    const useRef = React.useRef

${body}
  },
})
`

fs.writeFileSync(outFile, output, 'utf8')

const bytes = Buffer.byteLength(output)
console.log(`wrote ${path.relative(root, outFile)} — ${parts.length} parts, ${(bytes / 1024).toFixed(1)} KB`)
