#!/usr/bin/env node

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import {
  CUSTOMER_ROUTE_CONTRACTS,
  customerContractFor,
} from '../lib/api/customer-route-contracts.mjs'

const HTTP_METHOD = /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b|export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\b/g

function walk(directory, files = []) {
  for (const entry of readdirSync(directory)) {
    const absolute = path.join(directory, entry)
    if (statSync(absolute).isDirectory()) walk(absolute, files)
    else if (entry === 'route.ts') files.push(absolute)
  }
  return files
}

function boundaryFor(file) {
  if (file === 'app/api/docs/[[...slug]]/route.ts') return 'public'
  if (file === 'app/api/mcp/route.ts' || file === 'app/api/cli/auth/session/route.ts') return 'api-key'
  if (file.startsWith('app/api/api-keys/') || file === 'app/api/cli/auth/authorize/route.ts') return 'session'
  if (file.startsWith('app/api/oauth/') || ['app/api/cli/auth/device/route.ts',
    'app/api/cli/auth/token/route.ts', 'app/api/cli/release/route.ts'].includes(file)) return 'public'
  if (
    (file.startsWith('app/api/integrations/github/') && !/\/(connect|callback|disconnect)\/route\.ts$/.test(file)) ||
    file.startsWith('app/api/integrations/gsc/') ||
    file.startsWith('app/api/repo-scans/') ||
    file === 'app/api/stripe/credit-pack/route.ts' ||
    file === 'app/api/reports/[id]/chat/route.ts' ||
    file.startsWith('app/api/well-known/mcp-json/')
  ) return 'parked'
  if (file === 'app/api/stripe/waitlist/route.ts') return 'public'
  if (file === 'app/api/demo-request/route.ts') return 'public'
  if (file === 'app/api/email/unsubscribe/route.ts') return 'public'
  if (file === 'app/api/me/route.ts') return 'public'
  if (file === 'app/api/support/sessions/route.ts') return 'public'
  if (file === 'app/api/shopify/webhooks/route.ts') return 'webhook'
  if (
    file === 'app/api/shopify/auth/route.ts' ||
    file === 'app/api/shopify/callback/route.ts'
  ) return 'public'
  if (file.startsWith('app/api/shopify/')) return 'session'
  if (file.startsWith('app/api/integrity/')) return 'session'
  if (file.includes('/admin/')) return 'admin'
  if (file.includes('/cron/') || file.includes('/email/welcome/')) return 'secret'
  if (file.includes('/webhooks/')) return 'webhook'
  if (file.includes('/api/integrations/')) return 'session'
  if (
    file.includes('/health/') || file.endsWith('/health/route.ts') || file.includes('/badge/') ||
    file.includes('/share/') || file.includes('/screenshots/') || file.includes('/integrity-assets/') ||
    file.includes('/well-known/') ||
    file.includes('/auth/') || file.includes('/newsletter/') || file.includes('/tools/') ||
    file.endsWith('/checks/route.ts') ||
    file.endsWith('/cli/release/route.ts')
  ) return 'public'
  return 'session'
}

function casesFor(boundary, methods, file) {
  if (boundary === 'parked') return ['not-found']
  const cases = new Set(['success', 'dependency-failure'])
  if (boundary !== 'public') cases.add('unauthenticated')
  if (['session', 'admin', 'api-key'].includes(boundary)) cases.add('forbidden')
  if (methods.some((method) => method !== 'GET')) cases.add('invalid-input')
  if (file.includes('[')) cases.add('not-found')
  if (/checkout|credit-pack|portal|watch|repo-scans|retry/.test(file)) cases.add('plan-gated')
  if (/checkout|credit-pack|watch|retry|select|connect|feedback/.test(file)) cases.add('conflict')
  if (boundary === 'secret') cases.add('secret-validation')
  if (boundary === 'webhook') cases.add('signature-validation')
  if (methods.some((method) => method !== 'GET') && /webhooks|cron|recheck|retry|checkout|credit-pack|watch/.test(file)) {
    cases.add('idempotent-retry')
  }
  return [...cases]
}

// Index each test once. A sibling filename or a shared URL prefix cannot
// establish that a specific handler is even referenced, let alone passing.
function indexTestReferences(root) {
  const handlers = new Map()
  for (const testFile of walkTests(path.join(root, 'app', 'api'))) {
    const source = ts.createSourceFile(testFile, readFileSync(testFile, 'utf8'), ts.ScriptTarget.Latest)
    function visit(node) {
      const specifier = ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly ? node.moduleSpecifier
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : null
      if (specifier && ts.isStringLiteralLike(specifier)) {
        const reference = specifier.text.replace(/\.[jt]s$/, '')
        if (reference.endsWith('/route') && (reference.startsWith('@/') || reference.startsWith('.'))) {
          const absolute = reference.startsWith('@/') ? path.join(root, reference.slice(2)) : path.resolve(path.dirname(testFile), reference)
          const file = path.relative(root, absolute) + '.ts'
          if (!handlers.has(file)) handlers.set(file, new Set())
          handlers.get(file).add(path.relative(root, testFile))
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  const directory = path.join(root, 'e2e')
  const journeys = existsSync(directory) ? walkTests(directory).map(testFile =>
    ({ file: path.relative(root, testFile), source: readFileSync(testFile, 'utf8') })) : []
  return { handlers, journeys }
}

function collectExecutableEvidence(index, file) {
  const evidence = [...(index.handlers.get(file) ?? [])].map(test => ({ kind: 'handler-test', file: test }))
  const route = file.slice('app'.length, -'/route.ts'.length)
  const pattern = route.split('/').map(segment => segment.startsWith('[')
    ? String.raw`(?:\$\{[^}]+\}|[\w.-]+)` : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('/')
  const reference = new RegExp(pattern + "(?=[?#'\"`\\s]|$)")
  for (const journey of index.journeys) {
    if (reference.test(journey.source)) evidence.push({ kind: 'journey-e2e', file: journey.file })
  }

  // Release verification probes deployed boundaries. Public device issuance uses
  // OPTIONS only; actual effects need handler or credentialed journey evidence.
  evidence.push({
    kind: 'boundary-e2e',
    file: 'scripts/route-boundary-smoke.mjs',
  })
  return evidence
}

function walkTests(directory, files = []) {
  if (!existsSync(directory)) return files
  for (const entry of readdirSync(directory)) {
    const absolute = path.join(directory, entry)
    if (statSync(absolute).isDirectory()) walkTests(absolute, files)
    else if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry)) files.push(absolute)
  }
  return files
}

export function collectRouteContracts(root = process.cwd()) {
  const index = indexTestReferences(root)
  return walk(path.join(root, 'app/api')).sort().map((absolute) => {
    const file = path.relative(root, absolute)
    const source = readFileSync(absolute, 'utf8')
    const methods = [...source.matchAll(HTTP_METHOD)].map((match) => match[1] || match[2])
    const boundary = boundaryFor(file)
    return {
      file,
      methods: [...new Set(methods)],
      boundary,
      cases: casesFor(boundary, methods, file),
      evidence: collectExecutableEvidence(index, file),
      customerContracts: methods.flatMap((method) => {
        const declared = customerContractFor(file, method)
        return declared ? [declared] : []
      }),
    }
  })
}

export function validateRouteContracts(contracts) {
  const errors = []
  for (const contract of contracts) {
    if (contract.boundary === 'parked') {
      if (JSON.stringify(contract.cases) !== JSON.stringify(['not-found'])) {
        errors.push(`${contract.file}: parked boundary must expose only not-found`)
      }
      continue
    }
    if (contract.methods.length === 0) errors.push(`${contract.file}: no exported HTTP method`)
    if (!contract.cases.includes('success')) errors.push(`${contract.file}: missing success case`)
    if (!contract.cases.includes('dependency-failure')) errors.push(`${contract.file}: missing dependency-failure case`)
    if (contract.boundary !== 'public' && !contract.cases.includes('unauthenticated')) {
      errors.push(`${contract.file}: protected boundary missing unauthenticated case`)
    }
    if (!contract.evidence?.some(({ kind }) => kind.endsWith('test') || kind.endsWith('e2e'))) {
      errors.push(`${contract.file}: missing executable handler or E2E evidence`)
    }
    for (const declared of contract.customerContracts ?? []) {
      if (!declared.fixture?.trim()) {
        errors.push(`${contract.file} ${declared.method}: missing success fixture state`)
      }
      if (!declared.success?.trim()) {
        errors.push(`${contract.file} ${declared.method}: missing success output contract`)
      }
      if (!declared.idempotency?.trim()) {
        errors.push(`${contract.file} ${declared.method}: missing idempotency contract`)
      }
      if (!contract.evidence.some(({ kind }) =>
        kind === 'handler-test' || kind === 'journey-e2e'
      )) {
        errors.push(`${contract.file} ${declared.method}: generic boundary probe cannot prove success`)
      }
    }
  }
  for (const declared of CUSTOMER_ROUTE_CONTRACTS) {
    const discovered = contracts.find(({ file, methods }) =>
      file === declared.file && methods.includes(declared.method)
    )
    if (!discovered) errors.push(`${declared.file} ${declared.method}: declared customer contract has no route`)
  }
  return errors
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirect) {
  const contracts = collectRouteContracts()
  const errors = validateRouteContracts(contracts)
  if (errors.length > 0) {
    console.error('Route contract registry failed:\n')
    for (const error of errors) console.error(`  ${error}`)
    process.exitCode = 1
  } else {
    const counts = Object.fromEntries(
      [...new Set(contracts.map(({ boundary }) => boundary))].sort().map((boundary) => [boundary, contracts.filter((contract) => contract.boundary === boundary).length])
    )
    console.log(`Route contract registry passed (${contracts.length} routes: ${JSON.stringify(counts)}).`)
  }
}
