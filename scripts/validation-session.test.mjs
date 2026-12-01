import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveValidationDependencies, runValidationSession } from './validation-session.mjs'
function fixture() {
  const events = []
  return { events, options: { names: ['Validation-Web'],
    inspect: async () => ({ 'Validation-Web': { busy: false, latest: { id: 'failed-web-attempt' }, parked: 'web-old' },
      'Redis-ie4W': { busy: false, latest: { id: 'redis-old' }, parked: 'redis-old' } }),
    dependencies: async name => name === 'Validation-Web' ? ['Redis-ie4W'] : [],
    start: async (name, previousId) => { events.push('start:' + previousId); return name + '-owned' },
    wait: async (name, id) => events.push('wait:' + id), stop: async (name, id) => events.push('stop:' + id), command: async () => 0 } }
}
test('starts only required dependencies and stops them in reverse order', async () => {
  const { events, options } = fixture()
  assert.equal(await runValidationSession(options), 0)
  assert.deepEqual(events, ['start:redis-old', 'wait:Redis-ie4W-owned', 'start:web-old', 'wait:Validation-Web-owned',
    'stop:Validation-Web-owned', 'stop:Redis-ie4W-owned'])
})
test('cleans up after command or startup failure', async () => {
  for (const failure of ['command', 'wait']) {
    const { events, options } = fixture()
    options[failure] = async () => { throw new Error('fixture failure') }
    await assert.rejects(runValidationSession(options), /fixture failure/)
    assert.equal(events.at(-1), 'stop:Redis-ie4W-owned')
  }
})
test('leaves a concurrent replacement and an unconfirmed start outside its cleanup ownership', async () => {
  const { events, options } = fixture()
  const inspect = options.inspect
  options.inspect = async () => {
    const services = await inspect()
    if (events.includes('wait:Redis-ie4W-owned')) services['Validation-Web'].latest.id = 'another-deployment'
    return services
  }
  await assert.rejects(runValidationSession(options), /changed before startup/)
  assert.deepEqual(events, ['start:redis-old', 'wait:Redis-ie4W-owned', 'stop:Redis-ie4W-owned'])
  events.length = 0
  options.start = async () => { throw new Error('deployment identity unavailable') }
  await assert.rejects(runValidationSession(options), /identity unavailable/)
  assert.deepEqual(events, [])
})
test('refuses production dependencies and services already owned by another session', async () => {
  const { options } = fixture()
  await assert.rejects(runValidationSession({ ...options, dependencies: async () => ['Postgres'] }), /external service/)
  await assert.rejects(runValidationSession({ ...options, inspect: async () => ({ 'Validation-Web': { busy: true } }) }), /already running/)
})

const privateDomains = new Map([
  ['retained-validation-db.railway.internal', 'Postgres-wXo2'],
  ['validation-jobs.railway.internal', 'Redis-peQ7'],
  ['validation-target.railway.internal', 'Validation-Target'],
])

test('starts the private dependencies behind literal URLs and resolved shared values', () => {
  const variables = {
    DATABASE_URL: 'postgresql://app:example@retained-validation-db.railway.internal:5432/fixflags_release_20261018_2c1901dd',
    REDIS_URL: 'rediss://app:example@validation-jobs.railway.internal:6379/0',
    RELEASE_TARGET_ORIGIN: 'https://validation-target.railway.internal',
  }
  const references = { REDIS_URL: '${{shared.QUEUE_URL}}' }
  const saved = { ...variables, ...references }
  assert.deepEqual(resolveValidationDependencies({ name: 'Validation-Worker', privateDomains, saved,
    references, rendered: variables }), ['Postgres-wXo2', 'Redis-peQ7', 'Validation-Target'])
  assert.throws(() => resolveValidationDependencies({ name: 'Validation-Worker', privateDomains, saved,
    references: {}, rendered: variables }), /saved reference that cannot be resolved/)
})

test('starts the browser worker before waiting for hosted Web readiness', async () => {
  const { events, options } = fixture()
  const inspect = options.inspect
  options.inspect = async () => ({ ...(await inspect()),
    'Validation-Worker': { busy: false, latest: { id: 'worker-old' }, parked: 'worker-old' },
    'Postgres-wXo2': { busy: false, latest: { id: 'db-old' }, parked: 'db-old' },
    'Redis-peQ7': { busy: false, latest: { id: 'jobs-old' }, parked: 'jobs-old' },
  })
  const saved = {
    DATABASE_URL: 'postgresql://retained-validation-db.railway.internal/fixflags_release_test',
    REDIS_URL: 'redis://validation-jobs.railway.internal:6379',
  }
  options.dependencies = async name => ['Validation-Web', 'Validation-Worker'].includes(name)
    ? resolveValidationDependencies({ name, privateDomains, saved }) : []
  assert.equal(await runValidationSession(options), 0)
  assert.deepEqual(events, ['start:db-old', 'wait:Postgres-wXo2-owned', 'start:jobs-old', 'wait:Redis-peQ7-owned',
    'start:worker-old', 'wait:Validation-Worker-owned', 'start:web-old', 'wait:Validation-Web-owned',
    'stop:Validation-Web-owned', 'stop:Validation-Worker-owned', 'stop:Redis-peQ7-owned', 'stop:Postgres-wXo2-owned'])
})

test('refuses foreign stores and application databases assigned to the controlled target', () => {
  const resolve = DATABASE_URL => resolveValidationDependencies({ name: 'Validation-Target', privateDomains,
    saved: { DATABASE_URL } })
  assert.deepEqual(resolve('postgresql://retained-validation-db.railway.internal/fixflags_release_target'), ['Postgres-wXo2'])
  assert.throws(() => resolve('postgresql://production.railway.internal/fixflags_release_target'), /outside public validation/)
  assert.throws(() => resolve('postgresql://public.example/fixflags_release_target'), /outside public validation/)
  assert.throws(() => resolve('postgresql://retained-validation-db.railway.internal/fixflags_release_app'), /isolated validation database/)
})
