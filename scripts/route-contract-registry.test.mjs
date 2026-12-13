import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { collectRouteContracts, validateRouteContracts } from './route-contract-registry.mjs'

test('every API route is represented by a valid generated contract', () => {
  const contracts = collectRouteContracts()
  assert.ok(contracts.length > 0)
  assert.deepEqual(validateRouteContracts(contracts), [])
  assert.equal(new Set(contracts.map(({ file }) => file)).size, contracts.length)
  assert.ok(contracts.every(({ evidence }) => evidence.length > 0))
})

test('readiness is public and dependency-aware', () => {
  const readiness = collectRouteContracts().find(({ file }) => file === 'app/api/health/ready/route.ts')
  assert.deepEqual(readiness?.methods, ['GET'])
  assert.equal(readiness?.boundary, 'public')
  assert.ok(readiness?.cases.includes('dependency-failure'))
})

test('protected mutations include access and input contracts', () => {
  const contracts = collectRouteContracts().filter(({ boundary, methods }) => !['public', 'parked'].includes(boundary) && methods.some((method) => method !== 'GET'))
  assert.ok(contracts.length > 0)
  for (const contract of contracts) {
    assert.ok(contract.cases.includes('unauthenticated'), contract.file)
    assert.ok(contract.cases.includes('invalid-input'), contract.file)
  }
})

test('parked power-tool routes expose only the not-found contract', () => {
  const parked = collectRouteContracts().filter(({ boundary }) => boundary === 'parked')
  assert.ok(parked.length > 0)
  assert.ok(parked.every(({ cases }) => JSON.stringify(cases) === JSON.stringify(['not-found'])))
})

test('active machine APIs retain their actual session, key and public protocol boundaries', () => {
  const contracts = collectRouteContracts()
  for (const [file, boundary] of [
    ['app/api/api-keys/route.ts', 'session'], ['app/api/mcp/route.ts', 'api-key'],
    ['app/api/cli/auth/authorize/route.ts', 'session'], ['app/api/cli/auth/session/route.ts', 'api-key'],
    ['app/api/cli/auth/device/route.ts', 'public'], ['app/api/cli/auth/token/route.ts', 'public'],
    ['app/api/cli/release/route.ts', 'public'], ['app/api/oauth/authorize/route.ts', 'public'],
    ['app/api/webhooks/railway/route.ts', 'webhook'],
  ]) assert.equal(contracts.find(contract => contract.file === file)?.boundary, boundary, file)
})

test('secret and webhook boundaries declare validation and retry contracts', () => {
  const contracts = collectRouteContracts()
  const secret = contracts.filter(({ boundary }) => boundary === 'secret')
  const webhooks = contracts.filter(({ boundary }) => boundary === 'webhook')
  assert.ok(secret.length > 0)
  assert.ok(webhooks.length > 0)
  assert.ok(secret.every(({ cases }) => cases.includes('secret-validation')))
  assert.ok(webhooks.every(({ cases }) => cases.includes('signature-validation')))
  assert.ok(webhooks.every(({ cases }) => cases.includes('idempotent-retry')))
})

test('high-risk routes point to handler or credentialed journey evidence', () => {
  const highRisk = collectRouteContracts().filter(({ file }) =>
    /auth|github|reports|stripe|support|cron|health|tools|screenshots|repo-scans/.test(file)
  )
  assert.ok(highRisk.length > 0)
  for (const contract of highRisk) {
    assert.ok(
      contract.evidence.some(({ kind }) =>
        ['handler-test', 'journey-e2e', 'boundary-e2e'].includes(kind)
      ),
      contract.file
    )
  }
})

test('customer-loop success contracts require real fixture-backed evidence', () => {
  const declared = collectRouteContracts().flatMap(
    ({ customerContracts, evidence, file }) =>
      (customerContracts ?? []).map((contract) => ({ contract, evidence, file })),
  )
  assert.ok(declared.length >= 9)
  for (const { contract, evidence, file } of declared) {
    assert.ok(contract.input.length > 0, file)
    assert.ok(contract.success.length > 0, file)
    assert.ok(contract.fixture.length > 0, file)
    assert.ok(contract.idempotency.length > 0, file)
    assert.ok(contract.failures.length > 0, file)
    assert.ok(
      evidence.some(({ kind }) => kind === 'handler-test' || kind === 'journey-e2e'),
      `${file}: boundary smoke is not success evidence`,
    )
  }
})

test('indexes relative and alias handler imports without counting sibling names or unrelated journeys', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'fixflags-routes-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const saved = 'app/api/sites/[siteId]/watch'
  const active = saved + '/activate'
  function put(file, source) {
    const target = path.join(root, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, source)
  }
  for (const route of [saved, active]) put(route + '/route.ts', 'export function POST() {}')
  put(saved + '/__tests__/activation.test.ts', "import { POST } from '../activate/route'")
  put(saved + '/__tests__/route.test.ts', "// import { POST } from '../route'")
  put('app/api/__tests__/alias.test.ts', "await import('@/app/api/sites/[siteId]/watch/activate/route')")
  put('e2e/overview.spec.ts', "const route = '/api/sites/one/pages'")
  put('e2e/start.spec.ts', 'const route = `/api/sites/${id}/watch/activate?mode=one`')
  const routes = collectRouteContracts(root)
  const references = name => routes.find(x => x.file === name + '/route.ts').evidence
    .filter(e => e.kind !== 'boundary-e2e').map(e => e.file).sort()
  assert.deepEqual(references(saved), [])
  assert.deepEqual(references(active), ['app/api/__tests__/alias.test.ts',
    saved + '/__tests__/activation.test.ts', 'e2e/start.spec.ts'])
})
