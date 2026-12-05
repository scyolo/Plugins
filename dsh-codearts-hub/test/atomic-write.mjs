// The atomic JSON writer must survive concurrent renames.
//
// Background: `writeJsonAtomic()` writes a temp file and renames it over the target. On Windows
// that rename is not atomic-with-retry: when another process has the target open for replacement
// — a second keeper writing its heartbeat, Defender, the search indexer — it fails with
// EPERM/EACCES/EBUSY for a few milliseconds. The keeper log was full of
//   `heartbeat write failed: EPERM: operation not permitted, rename … -> codearts-hub-keeper.json`
// and a heartbeat that cannot be written makes a *live* keeper look dead, which is how a second
// keeper got spawned. The writer now retries the short list of transient codes.
//
// This is an integration test on purpose: real child processes, real contention, real rename.
// It cannot prove that contention occurred on every platform, so it asserts the property that
// matters — every writer reports success and the file is always valid JSON — rather than a
// specific retry count.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readJson, writeJsonAtomic } from '../lib/util.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const UTIL = path.join(HERE, '..', 'lib', 'util.js')

let passed = 0
async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}`)
    throw error
  }
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-codearts-atomic-'))
const target = path.join(home, 'contended.json')

await test('the writer round-trips a document and leaves no temp file behind', () => {
  writeJsonAtomic(target, { hello: 'world', n: 1 })
  assert.deepEqual(readJson(target, null), { hello: 'world', n: 1 })
  const leftovers = fs.readdirSync(home).filter(name => name.endsWith('.tmp'))
  assert.deepEqual(leftovers, [])
})

await test('a missing directory is created rather than throwing', () => {
  const nested = path.join(home, 'a', 'b', 'c.json')
  writeJsonAtomic(nested, { ok: true })
  assert.deepEqual(readJson(nested, null), { ok: true })
})

await test('the writer refuses to die when several processes rename the same path', async () => {
  const WORKERS = 6
  const WRITES = 25
  const script = `
    import { writeJsonAtomic } from ${JSON.stringify(new URL(`file:///${UTIL.replace(/\\/g, '/')}`).href)}
    const [target, worker] = process.argv.slice(2)
    for (let i = 0; i < ${WRITES}; i += 1) {
      writeJsonAtomic(target, { worker: Number(worker), i, pad: 'x'.repeat(400) })
    }
    process.stdout.write('done')
  `
  const scriptFile = path.join(home, 'worker.mjs')
  fs.writeFileSync(scriptFile, script, 'utf8')

  const results = await Promise.all(Array.from({ length: WORKERS }, (_, worker) => new Promise(resolve => {
    const child = spawn(process.execPath, [scriptFile, target, String(worker)], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', error => resolve({ worker, code: -1, stderr: String(error?.message ?? error) }))
    child.on('close', code => resolve({ worker, code, stdout, stderr }))
  })))

  const failures = results.filter(result => result.code !== 0 || result.stdout !== 'done')
  assert.deepEqual(
    failures.map(result => `worker ${result.worker} exit=${result.code} ${result.stderr.slice(0, 300)}`),
    [],
    'every concurrent writer must complete; a transient Windows rename lock must be retried, not lost',
  )

  // Whatever the interleaving, the file is a complete document written by one of the workers.
  const final = readJson(target, null)
  assert.ok(final && typeof final === 'object', 'the target must always parse as JSON')
  assert.ok(Number.isInteger(final.worker) && final.worker < WORKERS, `unexpected document: ${JSON.stringify(final)}`)
  // No half-written temp files survive a clean run.
  const leftovers = fs.readdirSync(home).filter(name => name.endsWith('.tmp'))
  assert.deepEqual(leftovers, [])
})

fs.rmSync(home, { recursive: true, force: true })
console.log(`\nALL PASS (${passed})`)
