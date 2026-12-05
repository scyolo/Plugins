// Session-slot accounting: a sequential run must never exhaust the pool, and only an early
// abort may cool an account down.

const { AccountPool, SLOT_LIMIT } = await import(new URL('../lib/pool.js', import.meta.url).href)

let failures = 0
const check = (label, condition, detail) => {
  if (condition) { console.log('PASS  ' + label); return }
  failures++
  console.log('FAIL  ' + label + (detail ? '  → ' + detail : ''))
}

const makePool = () => {
  const accounts = {
    order: ['a', 'b'],
    accounts: {
      a: { key: 'a', label: 'A', expiration: new Date(Date.now() + 3600_000).toISOString() },
      b: { key: 'b', label: 'B', expiration: new Date(Date.now() + 3600_000).toISOString() },
    },
  }
  return new AccountPool({
    getAccounts: () => accounts,
    saveAccounts: () => {},
    getUsage: () => ({ days: {} }),
    saveUsage: () => {},
    log: () => {},
    keeperAlive: () => false,
    reloadAccounts: () => {},
  })
}

// --- a fast sequential run keeps all slots available ------------------------
{
  const pool = makePool()
  let blockedSteps = 0
  for (let step = 0; step < 12; step++) {
    const account = pool.pick()
    if (!account) { blockedSteps++; continue }
    const hold = pool.markStart(account)
    pool.release(hold) // the stream ended before the next step started
  }
  check('12 sequential steps never ran out of slots', blockedSteps === 0, blockedSteps + ' blocked steps')
  check('all slots free after the run', pool.slots().every(item => item.free === SLOT_LIMIT))
}

// --- genuinely concurrent requests do occupy slots -------------------------
{
  const pool = makePool()
  const holds = []
  for (let i = 0; i < SLOT_LIMIT * 2; i++) {
    const account = pool.pick()
    if (!account) break
    holds.push(pool.markStart(account))
  }
  check('two accounts admit six concurrent requests', holds.length === SLOT_LIMIT * 2, 'got ' + holds.length)
  check('a seventh request finds no slot', pool.pick() === null)
  for (const hold of holds) pool.release(hold)
  check('slots return once the streams end', pool.pick() !== null)
}

// --- an early abort cools the account for the upstream hold window ----------
{
  const pool = makePool()
  const hold = pool.markStart(pool.pick())
  pool.release(hold, { cooling: true })
  const cooled = pool.slots().filter(item => item.free === 0).length
  check('aborted request keeps its account cooling', cooled >= 1, 'cooling accounts: ' + cooled)
  check('the other account is still selectable', pool.pick() !== null)
}

// --- release is idempotent -------------------------------------------------
{
  const pool = makePool()
  const hold = pool.markStart(pool.pick())
  pool.release(hold)
  pool.release(hold)
  check('double release does not free another slot twice', pool.slots().every(item => item.free === SLOT_LIMIT))
}

// --- a hold that never released cannot wedge the account forever -----------
{
  const pool = makePool()
  const hold = pool.markStart(pool.pick())
  hold.at = Date.now() - 20 * 60_000
  check('stale holds are dropped', pool.slots().every(item => item.free === SLOT_LIMIT))
}

console.log('\n' + (failures === 0 ? 'ALL PASS' : failures + ' FAILED'))
process.exit(failures === 0 ? 0 : 1)
