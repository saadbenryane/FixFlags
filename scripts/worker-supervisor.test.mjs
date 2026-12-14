import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { createDemandSupervisor } from '../lib/runtime/worker-supervisor.mjs'
import { signWake, WAKE_PATH } from '../lib/runtime/worker-wake.mjs'

function fixture() {
  let time = 1800000000000, parks = 0, cleaned = 0
  const secret = 'a'.repeat(32), children = [], failures = []
  const supervisor = createDemandSupervisor({ secret, now: () => time,
    start() {
      const child = Object.assign(new EventEmitter(), { sent: [], send(message) { this.sent.push(message.type) } })
      children.push(child)
      return { child, browsers: { stop: async () => { cleaned++ } } }
    },
    standby: async () => { assert.equal(cleaned, children.length); parks++ },
    fatal: error => failures.push(error),
  })
  function request(signature = signWake(secret, time), url = WAKE_PATH, method = 'POST') {
    let status
    supervisor.handle({ method, url, headers: { 'x-fixflags-wake': signature } },
      { setHeader() {}, writeHead(code) { status = code; return this }, end() {} })
    return status
  }
  return { supervisor, children, request, failures, advance: ms => { time += ms }, parks: () => parks }
}
const ready = child => child.emit('message', { type: 'fixflags:worker-state', state: 'ready' })
const idle = child => child.emit('message', { type: 'fixflags:park' })
const drained = (child, result) => {
  child.emit('message', { type: 'fixflags:drained', idle: result })
  child.emit('exit', 0, null)
}
test('health, unsigned, expired and wrongly signed requests never start consumers', () => {
  const f = fixture()
  f.supervisor.start(true)
  assert.equal(f.request('', '/api/health/ready', 'GET'), 200)
  for (const invalid of ['', signWake('b'.repeat(32), 1800000000000), signWake('a'.repeat(32), 1799999969999)])
    assert.equal(f.request(invalid), 403)
  assert.equal(f.children.length, 0)
})
test('wake coalesces, pins intake, drains and wakes again after standby', async () => {
  const f = fixture()
  f.supervisor.start(true)
  assert.equal(f.request(), 202)
  assert.equal(f.request(), 202)
  assert.equal(f.children.length, 1)
  const [child] = f.children
  ready(child)
  assert.equal(f.request(), 204)
  idle(child)
  assert.deepEqual(child.sent, [])
  f.advance(61_000)
  ready(child)
  idle(child)
  assert.deepEqual(child.sent, ['fixflags:drain'])
  drained(child, true)
  await setImmediate()
  assert.equal(f.parks(), 1)
  assert.equal(f.request(), 202)
  assert.equal(f.children.length, 2)
  assert.deepEqual(f.failures, [])
})
for (const source of ['wake', 'scheduler']) test(source + ' during drain replaces the consumer without losing demand', async () => {
  const f = fixture()
  f.supervisor.start(false)
  const [child] = f.children
  ready(child)
  idle(child)
  if (source === 'wake') assert.equal(f.request(), 202)
  drained(child, source === 'wake')
  await setImmediate()
  assert.equal(f.parks(), 0)
  assert.equal(f.children.length, 2)
  ready(f.children[1])
  assert.equal(f.request(), 204)
})
test('failed drain remains a failed process for Railway recovery', async () => {
  const f = fixture()
  f.supervisor.start(false)
  const [child] = f.children
  ready(child)
  idle(child)
  child.emit('exit', 1, null)
  await setImmediate()
  assert.equal(f.parks(), 0)
  assert.equal(f.failures.length, 1)
})
