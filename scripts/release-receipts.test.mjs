import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { REQUIRED_RELEASE_JOURNEYS } from './release-journeys.mjs'
import { assertCleanReleaseCandidate, buildReceiptContext, expectedReleaseArtifactLabels, expectedReleaseCommandLabels, hydrateReleaseFixtureEnvironment, inspectPlaywrightJourneys, RELEASE_CLI_VERSION, releaseStageCommands, requireStageJourneys, runReleaseStage, validateFinalReceiptObjects as validateProfileReceipts, validateWatchLaunchEvidence } from './release-receipts.mjs'
import { requiredReleaseStages, releaseProfile } from './release-profiles.mjs'
import { JOURNEYS_BY_STAGE } from './release-journeys.mjs'

const validateFinalReceiptObjects = (receipts, sha) => validateProfileReceipts(receipts, sha, 'paid-opening')

const SHA = 'a'.repeat(40)
function temp() { return mkdtempSync(path.join(tmpdir(), 'fixflags-release-')) }
function baseEnv(overrides = {}) {
  return {
    RELEASE_PROFILE: 'paid-opening',
    RELEASE_RUN_ID: 'run-1',
    RELEASE_ENV_URL: 'https://release.fixflags.test',
    RELEASE_ENV_API_KEY: 'ff_release_test',
    PRODUCTION_URL: 'https://fixflags.com',
    PRODUCTION_API_KEY: 'ff_production_test',
    RELEASE_WATCH_READ_DATABASE_URL: 'postgresql://watch:read@watch-db.test/fixflags_production',
    ...overrides,
  }
}
function report(ids, status = 'passed') {
  return { suites: [{ specs: ids.map((id) => ({ title: `[journey:${id}] proof`, tests: [{ results: [{ status }] }] })) }] }
}
function receipt(stage, overrides = {}) {
  return {
    schemaVersion: 2,
    profile: 'paid-opening',
    runId: 'run-1',
    stage,
    status: 'PASS',
    gitSha: SHA,
    targetOrigin: stage === 'foundation'
      ? null
      : stage === 'deployed'
        ? 'https://fixflags.com'
        : 'https://release.fixflags.test',
    databaseIdentityHash: ['foundation', 'fixture-binding', 'credentialed-core', 'billing-open', 'billing-closed', 'external'].includes(stage) ? 'db-hash' : null,
    apiKeyIdentityHash: null,
    watchDatabaseIdentityHash: stage === 'billing-open' ? 'watch-db-hash' : null,
    containerImageDigest: stage === 'foundation' ? `sha256:${'d'.repeat(64)}` : undefined,
    releaseEnvironmentRevision: stage === 'fixture-binding' ? SHA : undefined,
    watchLaunchReadiness: stage === 'billing-open' ? passingWatchEvidence() : undefined,
    journeys: [],
    commands: expectedReleaseCommandLabels(stage).map((label) => ({ label, exitCode: 0, durationMs: 1 })),
    artifacts: expectedReleaseArtifactLabels(stage).map((label) => ({ label, sha256: 'c'.repeat(64) })),
    ...overrides,
  }
}
function passingWatchEvidence(overrides = {}) {
  const passed = { status: 'passed', summary: 'Passed.' }
  return {
    schemaVersion: 1,
    gitSha: SHA,
    databaseIdentityHash: 'watch-db-hash',
    status: 'passed',
    asOf: '2026-10-06T00:00:00.000Z',
    windowStart: '2026-09-22T00:00:00.000Z',
    firstWatchRequestedAt: '2026-09-21T23:59:59.000Z',
    metrics: {
      observationDays: 14,
      scheduledExecutions: 100,
      qualifyingSchedules: 100,
      settledExecutions: 100,
      targetFailuresExcluded: 0,
      terminalCompletions: 99,
      terminalCompletionRate: 99,
      outcomeCoverage: { missingSelectedAssessments: 0 },
      lostScheduledRuns: 0,
      notificationAttempts: 2,
      durableNotificationRecords: 2,
      sentNotifications: 2,
      unchangedClearRuns: 97,
      unclassifiedQuietRuns: 0,
      quietViolations: 0,
      repeatedFailureGroups: 1,
      duplicateActiveFlagGroups: 0,
      costedExecutions: 100,
      missingCostExecutions: 0,
      medianWatchCostUsd: 0.4,
      projectedDailyCareCostUsd: 12,
    },
    gates: {
      sample: passed,
      terminalCompletion: passed,
      noLostRuns: passed,
      notificationRecords: passed,
      providerAcceptance: passed,
      quietClear: passed,
      flagDeduplication: passed,
      economics: passed,
    },
    ...overrides,
  }
}

describe('release evidence receipts', () => {
  it('requires the guarded legacy-column PostgreSQL checks in the foundation stage', () => {
    const persistence = releaseStageCommands('foundation').find(([label]) => label === 'website-persistence')
    assert.ok(persistence?.[2].includes('lib/audit/__tests__/legacy-scan-access-migration.integration.test.ts'))
    assert.ok(persistence?.[2].includes('lib/improvements/handoff-custody.integration.test.ts'))
    assert.ok(persistence?.[2].includes('lib/sites/application/__tests__/watch-alert.integration.test.ts'))
    assert.ok(persistence?.[2].includes('lib/runtime/__tests__/migration-coordination.integration.test.ts'))
  })
  it('requires website proof and rejects mixed profiles, missing journeys and paid stages', () => {
    assert.equal(releaseProfile({}), 'free-launch')
    assert.throws(() => releaseProfile({ RELEASE_PROFILE: 'unknown' }), /Unknown release profile/)
    const receipts = requiredReleaseStages().map(stage => receipt(stage, {
      profile: 'free-launch',
      journeys: (JOURNEYS_BY_STAGE[stage] ?? []).map(id => ({ id, status: 'PASS' })),
    }))
    assert.equal(validateProfileReceipts(receipts, SHA).profile, 'free-launch')
    assert.equal(receipts.flatMap(value => value.journeys).some(journey => journey.id === 'mcp-full-loop'), false)
    assert.throws(() => validateProfileReceipts(receipts.map(value => ({ ...value,
      journeys: value.journeys.filter(journey => journey.id !== 'outcome-loop'),
    })), SHA), /Missing PASS evidence.*outcome-loop/)
    assert.throws(() => validateProfileReceipts(receipts.map(value => ({ ...value, profile: 'paid-opening' })), SHA), /profile mismatch/)
    assert.throws(() => validateProfileReceipts([...receipts, receipt('billing-open')], SHA), /Unknown release receipt stage/)
  })
  it('rejects dirty tracked and untracked source while ignoring owned release artifacts', () => {
    assert.throws(() => assertCleanReleaseCandidate(' M lib/audit/runner.ts\n'), /source changes/)
    assert.throws(() => assertCleanReleaseCandidate('?? scripts/new-proof.mjs\n'), /source changes/)
    assert.doesNotThrow(() => assertCleanReleaseCandidate('?? test-results/release/run-1/final.json\n'))
  })
  it('refuses source edits between release commands', () => {
    let reads = 0, executions = 0
    const value = runReleaseStage('deployed', baseEnv(), { workingDirectory: temp(), gitSha: SHA, repositoryStatus: '',
      readCandidate: () => ({ gitSha: SHA, status: ++reads > 2 ? ' M app/page.tsx\n' : '' }),
      commands: [['first', 'proof', []], ['second', 'proof', []]], executor: () => { executions++; return { status: 0 } },
    })
    assert.equal(value.status, 'FAIL')
    assert.equal(executions, 1)
    assert.match(value.reason, /source changes/)
  })
  it('refuses a changed revision between release commands', () => {
    let reads = 0
    const value = runReleaseStage('deployed', baseEnv(), { workingDirectory: temp(), gitSha: SHA, repositoryStatus: '',
      readCandidate: () => ({ gitSha: ++reads > 2 ? 'b'.repeat(40) : SHA, status: '' }),
      commands: [['first', 'proof', []]], executor: () => ({ status: 0 }),
    })
    assert.equal(value.status, 'FAIL')
    assert.match(value.reason, /revision changed/)
  })
  it('recognizes title annotations and rejects skipped proof', () => {
    assert.deepEqual(Object.keys(inspectPlaywrightJourneys(report(['anonymous-claim']))), ['anonymous-claim'])
    assert.deepEqual(Object.keys(inspectPlaywrightJourneys(report(['mcp-full-loop']))), ['mcp-full-loop'])
    assert.throws(() => requireStageJourneys('credentialed-core', report(REQUIRED_RELEASE_JOURNEYS, 'skipped')), /skipped or interrupted/)
  })

  it('rejects a missing required journey', () => {
    assert.throws(() => requireStageJourneys('credentialed-core', report(['anonymous-claim'])), /Missing required release journey/)
  })

  it('rejects duplicate journey evidence instead of collapsing it into a PASS', () => {
    const ids = [
      ...REQUIRED_RELEASE_JOURNEYS.filter((id) => !['billing-webhook-active', 'billing-revoked', 'watch-child-notification'].includes(id)),
      'anonymous-claim',
    ]
    assert.throws(
      () => requireStageJourneys('credentialed-core', report(ids)),
      /did not appear exactly once/,
    )
  })

  it('forces Git HEAD instead of RELEASE_GIT_SHA and never serializes secrets', () => {
    const workingDirectory = temp()
    const env = baseEnv({ RELEASE_GIT_SHA: 'b'.repeat(40), PRODUCTION_API_KEY: 'ff_live_secret' })
    const value = runReleaseStage('deployed', env, { workingDirectory, gitSha: SHA, repositoryStatus: '', commands: [], executor: () => ({ status: 0 }) })
    assert.equal(value.gitSha, SHA)
    assert.ok(!JSON.stringify(value).includes('ff_live_secret'))
  })

  it('records command failure as FAIL and exits no false PASS path', () => {
    const value = runReleaseStage('deployed', baseEnv(), { workingDirectory: temp(), gitSha: SHA, repositoryStatus: '', commands: [['proof', 'false', []]], executor: () => ({ status: 7 }) })
    assert.equal(value.status, 'FAIL')
  })

  it('filters each browser stage to its owned web journeys and excludes parked stages', () => {
    const core = releaseStageCommands('credentialed-core')[0][2].at(-1)
    const billingCommands = releaseStageCommands('billing-open')
    const billing = billingCommands.find(([label]) => label === 'credentialed-journeys')[2].at(-1)
    assert.match(core, /anonymous-claim/)
    assert.doesNotMatch(core, /billing-webhook-active/)
    assert.match(billing, /billing-webhook-active/)
    assert.deepEqual(
      billingCommands.map(([label]) => label),
      ['watch-launch-readiness', 'credentialed-journeys'],
    )
    assert.deepEqual(
      expectedReleaseArtifactLabels('billing-open'),
      ['watch-launch-readiness', 'playwright-report'],
    )
    assert.deepEqual(expectedReleaseCommandLabels('registry-cli'), [])
    assert.deepEqual(expectedReleaseArtifactLabels('registry-cli'), ['cli-registry-evidence', 'playwright-report'])
    assert.deepEqual(expectedReleaseCommandLabels('deployed'), ['deployment-attestation', 'deployed-smoke'])
  })

  it('binds paid-opening Watch evidence to the candidate, database, and every threshold', () => {
    const context = { gitSha: SHA, watchDatabaseIdentityHash: 'watch-db-hash' }
    assert.equal(validateWatchLaunchEvidence(passingWatchEvidence(), context).status, 'passed')
    assert.throws(
      () => validateWatchLaunchEvidence(passingWatchEvidence({ gitSha: 'b'.repeat(40) }), context),
      /revision mismatch/,
    )
    assert.throws(
      () => validateWatchLaunchEvidence(passingWatchEvidence({ status: 'collecting' }), context),
      /is not passed/,
    )
    assert.throws(
      () => validateWatchLaunchEvidence(passingWatchEvidence({
        metrics: { ...passingWatchEvidence().metrics, scheduledExecutions: 99 },
      }), context),
      /thresholds/,
    )
    for (const changed of [{ qualifyingSchedules: 99 }, { settledExecutions: 99 }, { sentNotifications: 0 },
      { terminalCompletions: 98 }, { terminalCompletionRate: 100 }, { targetFailuresExcluded: 100 }]) {
      assert.throws(() => validateWatchLaunchEvidence(passingWatchEvidence({
        metrics: { ...passingWatchEvidence().metrics, ...changed },
      }), context), /thresholds/)
    }
    for (const outcomeCoverage of [undefined, { missingSelectedAssessments: 1 }]) {
      assert.throws(
        () => validateWatchLaunchEvidence(passingWatchEvidence({
          metrics: { ...passingWatchEvidence().metrics, outcomeCoverage },
        }), context),
        /complete selected Outcome assessment records/,
      )
    }
    assert.throws(
      () => validateWatchLaunchEvidence(passingWatchEvidence({
        gates: {
          ...passingWatchEvidence().gates,
          notificationRecord: passingWatchEvidence().gates.notificationRecords,
        },
      }), context),
      /incomplete gate proof/,
    )
    assert.throws(
      () => validateWatchLaunchEvidence(passingWatchEvidence({
        gates: Object.fromEntries(
          Object.entries(passingWatchEvidence().gates).filter(([name]) => name !== 'quietClear'),
        ),
      }), context),
      /incomplete gate proof/,
    )
    assert.throws(
      () => validateWatchLaunchEvidence(passingWatchEvidence({
        metrics: {
          ...passingWatchEvidence().metrics,
          durableNotificationRecords: 1,
        },
      }), context),
      /thresholds/,
    )
    assert.throws(
      () => validateWatchLaunchEvidence(passingWatchEvidence({
        firstWatchRequestedAt: '2026-09-23T00:00:00.000Z',
      }), context),
      /observation window/,
    )
  })

  it('hydrates browser inputs from a private fixture manifest without exposing its values', () => {
    const workingDirectory = temp()
    const manifestPath = path.join(workingDirectory, 'fixtures.json')
    writeFileSync(manifestPath, JSON.stringify({ fixtures: { pro: { email: 'pro@example.test', password: 'hidden', reportId: 'report', apiKey: 'ff_secret', siteId: 'site-1', outcomeId: 'outcome-1' }, free: {}, studio: {}, share: {}, watch: {}, waitlistReleased: {}, waitlistBlocked: {} } }))
    chmodSync(manifestPath, 0o600)
    const hydrated = hydrateReleaseFixtureEnvironment({ RELEASE_FIXTURE_MANIFEST: manifestPath })
    assert.equal(hydrated.E2E_PRO_EMAIL, 'pro@example.test')
    assert.equal(hydrated.RELEASE_ENV_API_KEY, 'ff_secret')
    assert.equal(hydrated.E2E_SITE_ID, 'site-1')
    assert.equal(hydrated.E2E_SITE_OWNER_EMAIL, 'pro@example.test')
    assert.equal(hydrated.E2E_SITE_OWNER_PASSWORD, 'hidden')
    assert.equal(hydrated.E2E_OUTCOME_ID, 'outcome-1')
  })

  it('attests the exact release-environment revision before provisioning fixtures', () => {
    const workingDirectory = temp()
    const manifestPath = path.join(workingDirectory, 'fixtures.json')
    const commandOrder = []
    const fixtureEnv = baseEnv({
      RELEASE_E2E_TARGET: 'remote',
      RELEASE_FRESH_DATABASE_URL: 'postgresql://release:test@db.test/fixflags_release',
      RELEASE_FIXTURE_MANIFEST: manifestPath,
      RELEASE_WATCH_MAILBOX: 'validationalerts+run-1@fixflags.com',
    })
    const databaseIdentityHash = buildReceiptContext('fixture-binding', fixtureEnv, { gitSha: SHA }).databaseIdentityHash
    const value = runReleaseStage('fixture-binding', fixtureEnv, {
      workingDirectory,
      gitSha: SHA,
      repositoryStatus: '',
      executor: (_executable, args, commandEnv) => {
        commandOrder.push(args[0])
        if (args.includes('scripts/release-revision-attestation.mjs')) {
          writeFileSync(commandEnv.RELEASE_REVISION_EVIDENCE_FILE, JSON.stringify({
            schemaVersion: 1,
            targetOrigin: 'https://release.fixflags.test',
            expectedGitSha: SHA,
            runningCommit: SHA,
          }))
        } else {
          writeFileSync(manifestPath, JSON.stringify({
            schemaVersion: 1,
            runId: 'run-1',
            gitSha: SHA,
            targetOrigin: 'https://release.fixflags.test',
            databaseIdentityHash,
            fixtures: {},
          }), { mode: 0o600 })
          chmodSync(manifestPath, 0o600)
        }
        return { status: 0 }
      },
    })
    assert.equal(value.status, 'PASS')
    assert.deepEqual(commandOrder, ['scripts/release-revision-attestation.mjs', 'tsx'])
    assert.equal(value.releaseEnvironmentRevision, SHA)
  })

  it('runs and preserves passing Watch evidence before the paid-open journey', () => {
    const workingDirectory = temp()
    const directory = path.join(workingDirectory, 'test-results', 'release', 'run-1')
    mkdirSync(directory, { recursive: true })
    const manifestPath = path.join(workingDirectory, 'fixtures.json')
    const env = baseEnv({
      RELEASE_FRESH_DATABASE_URL: 'postgresql://release:test@db.test/fixflags_release',
      RELEASE_FIXTURE_MANIFEST: manifestPath,
      E2E_ADMIN_EMAIL: 'admin@example.test',
      E2E_ADMIN_PASSWORD: 'fixture',
      E2E_GATE_MEMBER_RELEASED_ENTRY_ID: 'released-entry',
      E2E_GATE_MEMBER_BLOCKED_ENTRY_ID: 'blocked-entry',
      E2E_STRIPE_SECRET_KEY: 'sk_test_fixture',
      E2E_PAID_OPEN_EXPECTED: 'true',
    })
    const context = buildReceiptContext('billing-open', env, { gitSha: SHA })
    writeFileSync(manifestPath, JSON.stringify({
      schemaVersion: 1,
      runId: 'run-1',
      gitSha: SHA,
      targetOrigin: 'https://release.fixflags.test',
      databaseIdentityHash: context.databaseIdentityHash,
      fixtures: {},
    }), { mode: 0o600 })
    chmodSync(manifestPath, 0o600)

    const commandOrder = []
    const value = runReleaseStage('billing-open', env, {
      workingDirectory,
      gitSha: SHA,
      repositoryStatus: '',
      executor: (_executable, args, commandEnv) => {
        if (args.includes('watch:launch-readiness')) {
          commandOrder.push('watch-launch-readiness')
          writeFileSync(
            commandEnv.RELEASE_WATCH_READINESS_EVIDENCE_FILE,
            JSON.stringify(passingWatchEvidence({
              databaseIdentityHash: context.watchDatabaseIdentityHash,
            })),
          )
        } else {
          commandOrder.push('credentialed-journeys')
          writeFileSync(
            path.join(directory, 'billing-open-playwright.json'),
            JSON.stringify(report(['billing-webhook-active'])),
          )
        }
        return { status: 0 }
      },
    })

    assert.equal(value.status, 'PASS')
    assert.deepEqual(commandOrder, ['watch-launch-readiness', 'credentialed-journeys'])
    assert.equal(value.watchLaunchReadiness.status, 'passed')
    assert.deepEqual(
      value.artifacts.map((artifact) => artifact.label).sort(),
      ['playwright-report', 'watch-launch-readiness'],
    )
  })

  it('does not mint a customer release receipt for the parked registry CLI stage', () => {
    const workingDirectory = temp()
    const directory = path.join(workingDirectory, 'test-results', 'release', 'run-1')
    mkdirSync(directory, { recursive: true })
    const value = runReleaseStage('registry-cli', baseEnv({ E2E_AUDIT_URL: 'https://fixflags.com' }), {
      workingDirectory,
      gitSha: SHA,
      repositoryStatus: '',
      executor: (_executable, args, commandEnv) => {
        if (args.includes('scripts/verify-cli-registry.mjs')) {
          writeFileSync(commandEnv.RELEASE_CLI_REGISTRY_EVIDENCE_FILE, JSON.stringify({
            schemaVersion: 1,
            packageName: 'fixflags',
            version: RELEASE_CLI_VERSION,
            tag: 'candidate',
            installedVersion: RELEASE_CLI_VERSION,
            integrity: 'sha512-proof',
            gitSha: SHA,
          }))
        } else {
          writeFileSync(path.join(directory, 'registry-cli-playwright.json'), JSON.stringify(report(['cli-registry-loop'])))
        }
        return { status: 0 }
      },
    })
    assert.equal(value.status, 'BLOCKED')
    assert.match(value.reason, /Unknown release stage/)
  })

  it('injects forced HEAD and records attested deployed commit evidence', () => {
    const workingDirectory = temp()
    let observedEnv
    const value = runReleaseStage('deployed', baseEnv(), {
      workingDirectory,
      gitSha: SHA,
      repositoryStatus: '',
      executor: (_executable, args, commandEnv) => {
        observedEnv = commandEnv
        if (args.includes('scripts/release-deployment-attestation.mjs')) {
          writeFileSync(commandEnv.RELEASE_DEPLOYMENT_EVIDENCE_FILE, JSON.stringify({
            schemaVersion: 2,
            gitSha: SHA,
            ci: { status: 'SUCCESS', completedAt: '2026-08-25T20:00:00.000Z', checks: [{ name: 'verify', completedAt: '2026-08-25T20:00:00.000Z' }] },
            services: [
              { role: 'web', state: 'SUCCESS', gitSha: SHA, deploymentId: 'web-1', transitionSource: 'railway.statusUpdatedAt', imageDigest: 'sha256:' + 'd'.repeat(64), transitionedAt: '2026-08-25T20:01:00.000Z' },
              { role: 'worker', state: 'SUCCESS', gitSha: SHA, deploymentId: 'worker-1', transitionSource: 'railway.statusUpdatedAt', imageDigest: 'sha256:' + 'd'.repeat(64), transitionedAt: '2026-08-25T20:02:00.000Z' },
            ],
          }))
        } else {
          writeFileSync(commandEnv.RELEASE_SMOKE_EVIDENCE_FILE, JSON.stringify({ targetOrigin: baseEnv().PRODUCTION_URL, expectedCommit: SHA, runningCommit: SHA, routeCount: 42 }))
        }
        return { status: 0 }
      },
    })
    assert.equal(observedEnv.RELEASE_EXPECTED_GIT_SHA, SHA)
    assert.equal(value.status, 'PASS')
    assert.equal(value.deployed.runningCommit, SHA)
    assert.equal(value.deployed.routeCount, 42)
    assert.equal(value.deployed.ci.status, 'SUCCESS')
    assert.deepEqual(value.deployed.services.map((service) => service.role), ['web', 'worker'])
  })

  it('never hydrates release fixture manifests into production stages', () => {
    const workingDirectory = temp()
    let observedEnv
    const value = runReleaseStage('deployed', baseEnv({ RELEASE_FIXTURE_MANIFEST: path.join(workingDirectory, 'missing-release-fixtures.json'), E2E_API_KEY: 'fixture-secret' }), {
      workingDirectory,
      gitSha: SHA,
      repositoryStatus: '',
      executor: (_executable, args, commandEnv) => {
        observedEnv = commandEnv
        if (args.includes('scripts/release-deployment-attestation.mjs')) {
          writeFileSync(commandEnv.RELEASE_DEPLOYMENT_EVIDENCE_FILE, JSON.stringify({
            schemaVersion: 2,
            gitSha: SHA,
            ci: { status: 'SUCCESS', completedAt: '2026-08-25T20:00:00.000Z', checks: [{ name: 'verify', completedAt: '2026-08-25T20:00:00.000Z' }] },
            services: [
              { role: 'web', state: 'SUCCESS', gitSha: SHA, transitionSource: 'railway.statusUpdatedAt', imageDigest: 'sha256:' + 'd'.repeat(64), transitionedAt: '2026-08-25T20:01:00.000Z' },
              { role: 'worker', state: 'SUCCESS', gitSha: SHA, transitionSource: 'railway.statusUpdatedAt', imageDigest: 'sha256:' + 'd'.repeat(64), transitionedAt: '2026-08-25T20:02:00.000Z' },
            ],
          }))
        } else {
          writeFileSync(commandEnv.RELEASE_SMOKE_EVIDENCE_FILE, JSON.stringify({ targetOrigin: 'https://fixflags.com', expectedCommit: SHA, runningCommit: SHA, routeCount: 42 }))
        }
        return { status: 0 }
      },
    })
    assert.equal(value.status, 'PASS')
    assert.equal(observedEnv.E2E_BASE_URL, 'https://fixflags.com')
    assert.equal(observedEnv.E2E_API_KEY, undefined)
    assert.equal(observedEnv.RELEASE_FIXTURE_MANIFEST, undefined)
    assert.equal(observedEnv.RELEASE_ENV_API_KEY, undefined)
  })

  it('records missing proof as BLOCKED', () => {
    const workingDirectory = temp()
    const directory = path.join(workingDirectory, 'test-results', 'release', 'run-1')
    mkdirSync(directory, { recursive: true })
    writeFileSync(path.join(directory, 'credentialed-core-playwright.json'), JSON.stringify(report(['anonymous-claim'])))
    const value = runReleaseStage('credentialed-core', baseEnv(Object.fromEntries([
      'E2E_AUDIT_URL','E2E_SIGNUP_PASSWORD','E2E_2FA_EMAIL','E2E_2FA_PASSWORD','E2E_2FA_BACKUP_CODE','E2E_WEBAUTHN_CREDENTIAL_ID','E2E_WEBAUTHN_PRIVATE_KEY','E2E_WEBAUTHN_USER_HANDLE','E2E_BILLING_FREE_EMAIL','E2E_BILLING_FREE_PASSWORD','E2E_BILLING_PAID_EMAIL','E2E_BILLING_PAID_PASSWORD','E2E_SHARE_OWNER_EMAIL','E2E_SHARE_OWNER_PASSWORD','E2E_SHARE_REPORT_ID','E2E_SHARE_PASSWORD','E2E_API_KEY',
    ].map((name) => [name, 'fixture']))), { workingDirectory, gitSha: SHA, repositoryStatus: '', commands: [] })
    assert.equal(value.status, 'BLOCKED')
  })

  it('rejects mixed runs, stale revisions, and incomplete canonical journeys', () => {
    const stages = ['foundation','fixture-binding','credentialed-core','billing-open','billing-closed','external','deployed']
    const receipts = stages.map((stage) => receipt(stage))
    assert.throws(() => validateFinalReceiptObjects(receipts, SHA), /Missing PASS evidence/)
    const all = receipts.map((value) => ({ ...value, journeys: (value.stage === 'credentialed-core'
      ? REQUIRED_RELEASE_JOURNEYS.filter((id) => !['billing-webhook-active','billing-revoked','watch-child-notification'].includes(id))
      : value.stage === 'billing-open' ? ['billing-webhook-active']
      : value.stage === 'billing-closed' ? ['billing-revoked']
      : value.stage === 'external' ? ['watch-child-notification'] : []).map((id) => ({ id, status: 'PASS' })) }))
    const separated = all.map((value) =>
      value.stage === 'deployed'
        ? { ...value, targetOrigin: 'https://fixflags.com' }
        : value,
    )
    assert.doesNotThrow(() => validateFinalReceiptObjects(separated, SHA))
    assert.throws(
      () => validateFinalReceiptObjects(
        separated.map((value) => value.stage === 'billing-open'
          ? { ...value, watchLaunchReadiness: undefined }
          : value),
        SHA,
      ),
      /no passing Watch launch evidence/,
    )
    assert.throws(
      () => validateFinalReceiptObjects(
        separated.map((value) => value.stage === 'billing-open'
          ? {
              ...value,
              watchLaunchReadiness: {
                ...value.watchLaunchReadiness,
                gates: {},
              },
            }
          : value),
        SHA,
      ),
      /no passing Watch launch evidence/,
    )
    assert.throws(
      () => validateFinalReceiptObjects([...separated, { ...receipt('deployed'), targetOrigin: 'https://wrong-production.example' }], SHA),
      /duplicate stages/,
    )
    assert.throws(() => validateFinalReceiptObjects(all.map((value, index) => index === 1 ? { ...value, runId: 'other' } : value), SHA), /mixed run IDs/)
    assert.throws(() => validateFinalReceiptObjects(all, 'b'.repeat(40)), /current Git HEAD/)
    assert.throws(
      () => validateFinalReceiptObjects([...separated, receipt('registry-cli')], SHA),
      /Unknown release receipt stage: registry-cli/,
    )
  })

  it('rejects manually minted command evidence and exposes no record-PASS command', () => {
    const stages = ['foundation','fixture-binding','credentialed-core','billing-open','billing-closed','external','deployed']
    const forged = stages.map((stage) => receipt(stage))
    forged[0] = { ...forged[0], commands: [] }
    assert.throws(() => validateFinalReceiptObjects(forged, SHA), /command evidence is incomplete/)
    const cli = spawnSync(process.execPath, ['scripts/release-receipts.mjs', 'record', 'foundation'], { encoding: 'utf8' })
    assert.notEqual(cli.status, 0)
    assert.match(cli.stderr, /Use release-receipts\.mjs stage/)
  })

  it('writes schema-v2 receipts without environment contents', () => {
    const workingDirectory = temp()
    runReleaseStage('deployed', baseEnv({ SOME_SECRET: 'never-write-me' }), { workingDirectory, gitSha: SHA, repositoryStatus: '', commands: [] })
    const serialized = readFileSync(path.join(workingDirectory, 'test-results/release/run-1/deployed.json'), 'utf8')
    assert.match(serialized, /"schemaVersion": 2/)
    assert.ok(!serialized.includes('never-write-me'))
  })
})
