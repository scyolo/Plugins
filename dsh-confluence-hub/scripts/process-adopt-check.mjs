// Unit test for ProcessHost's gateway re-adoption logic.
//
// Two things must hold:
//   - a gateway left behind by an earlier activation is found by its listening port
//     and its real executable path, so 设置 → 停止 can still stop it;
//   - a *different* program holding the same port is never adopted.
//
// Run: node scripts/process-adopt-check.mjs [port]
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const source = fs.readFileSync(path.join(root, 'index.js'), 'utf8')

// Extract the class text by brace matching.
function extractClass(text, name) {
  const start = text.indexOf(`class ${name} {`)
  if (start < 0) throw new Error(`class ${name} not found`)
  let depth = 0
  for (let i = text.indexOf('{', start); i < text.length; i += 1) {
    if (text[i] === '{') depth += 1
    else if (text[i] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  throw new Error('unbalanced class body')
}

const classText = extractClass(source, 'ProcessHost')
const factory = new Function(
  'fs', 'path', 'spawn', 'execFileSync', 'stateDir', 'safeMessage',
  `${classText}
  ProcessHost.runtime = { spawn, execFileSync };
  return ProcessHost;`,
)
const ProcessHost = factory(
  fs, path, spawn, execFileSync,
  () => path.join(root, '.tmp-state'),
  error => String(error?.message ?? error),
)

const port = Number(process.argv[2]) || 8788

// The gateway directory recorded in the plugin config, when available.
function configuredGatewayDir() {
  try {
    const configPath = path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh', 'workbuddy-hub', 'config.json')
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    return String(raw.gatewayDir || '')
  } catch {
    // No saved config: fall back to the same discovery the plugin itself uses, so
    // this check never needs a hard-coded personal path to run.
    return String(process.env.WB_GATEWAY_DIR || '')
  }
}

const host = new ProcessHost()
const directory = configuredGatewayDir()
console.log(`  port = ${port}`)
console.log(`  gatewayDir = ${directory}`)

const problems = []
const found = host.findGatewayByPort(port, directory)
if (!found) {
  problems.push(`no gateway process found listening on ${port} inside ${directory}`)
} else {
  console.log(`  按端口找到网关：PID ${found.pid}`)
  console.log(`    ${found.executable}`)
}

// A directory that cannot own that executable must never match.
const stranger = host.findGatewayByPort(port, path.join(root, 'definitely-not-the-gateway'))
if (stranger) {
  problems.push(`adopted an unrelated process for a foreign directory: ${JSON.stringify(stranger)}`)
} else {
  console.log('  对无关目录：正确拒绝 ✓')
}

if (problems.length === 0) {
  console.log('\nRESULT: 端口接管判定正确')
  process.exit(0)
}
console.log('\nRESULT: FAILED')
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)