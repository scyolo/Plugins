import assert from "node:assert/strict"
import { mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { appendEvent, clearEvents, deleteEvent, queryEvents } from "../store.mjs"

test("event summaries use all matching pages, count requests once and exclude cleanup", t => {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "magpie-activity-"))
  t.after(() => {
    assert.equal(realpathSync(directory), directory)
    rmSync(directory, { recursive: true })
  })
  const first = { provider: "xingchi", status: "completed", kind: "archive", mode: "archive", archivedItems: 112 }
  const signal = { provider: "xingchi", status: "completed", kind: "native", mode: "native", code: "native_signal" }
  const archived = appendEvent(directory, { ...first, code: "archived" })
  appendEvent(directory, first) // Older record without a code, same history size.
  appendEvent(directory, { ...first, code: "cleaned", archivedItems: 0, modelItemsForThreshold: 0 })
  appendEvent(directory, { ...first, kind: "error", status: "failed", code: "upstream_error" })
  appendEvent(directory, signal)
  appendEvent(directory, { ...signal, provider: "omniai" })

  const filter = { provider: "xingchi", pageSize: 1 }
  const results = queryEvents(directory, filter)
  assert.equal(results.total, 5)
  assert.equal(results.counts.all, 6)
  assert.deepEqual(results.summary, { archivedRequests: 2, nativeSignals: 1, failedRequests: 1 })
  assert.deepEqual(queryEvents(directory, { ...filter, page: 5 }).summary, results.summary)
  assert.deepEqual(queryEvents(directory, { ...filter, since: results.revision }), { unchanged: true })
  assert.deepEqual(queryEvents(directory, { kind: "native" }).summary, { archivedRequests: 0, nativeSignals: 2, failedRequests: 0 })

  deleteEvent(directory, archived.id)
  const remaining = queryEvents(directory, { provider: "xingchi", kind: "archive" })
  assert.equal(remaining.summary.archivedRequests, 1)
  assert.equal(remaining.items.find(row => !row.code).modelItemsForThreshold, undefined)
  assert.equal(remaining.items.find(row => row.code === "cleaned").modelItemsForThreshold, 0)
  clearEvents(directory, filter)
  assert.deepEqual(queryEvents(directory, filter).summary, { archivedRequests: 0, nativeSignals: 0, failedRequests: 0 })
  assert.equal(queryEvents(directory).summary.nativeSignals, 1)
})
