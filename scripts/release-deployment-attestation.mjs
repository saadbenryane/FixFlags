#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { chmodSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { releaseStageCommands } from './release-receipts.mjs'

const serviceRoles = ['web', 'worker']

function runJson(executable, args) {
  return JSON.parse(execFileSync(executable, args, { encoding: 'utf8' }))
}

function currentGitSha() {
  return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
}

export function attestSuccessfulChecks(checkRuns) {
  if (!Array.isArray(checkRuns) || checkRuns.length === 0) {
    throw new Error('The candidate revision has no GitHub check runs')
  }
  if (checkRuns.some((check) => check.status !== 'completed' || check.conclusion !== 'success')) {
    throw new Error('The candidate revision has incomplete, skipped, or failed GitHub checks')
  }
  const completedAt = checkRuns
    .map((check) => Date.parse(check.completed_at))
    .reduce((latest, value) => Math.max(latest, value), 0)
  if (!Number.isFinite(completedAt) || completedAt <= 0) {
    throw new Error('GitHub checks have no valid completion timestamp')
  }
  return {
    status: 'SUCCESS',
    completedAt: new Date(completedAt).toISOString(),
    checks: checkRuns.map((check) => ({
      name: check.name,
      completedAt: check.completed_at,
    })),
  }
}

export function attestLocalFoundation(receipt, gitSha) {
  const labels = releaseStageCommands('foundation').map(([label]) => label)
  if (receipt?.schemaVersion !== 2 || receipt.stage !== 'foundation' || receipt.status !== 'PASS' || receipt.profile !== 'free-launch' || receipt.gitSha !== gitSha)
    throw new Error('Local foundation proof must be a passing free-launch receipt for the exact candidate')
  if (JSON.stringify(receipt.commands?.map(command => command.label)) !== JSON.stringify(labels) || receipt.commands.some(command => command.exitCode !== 0))
    throw new Error('Local foundation command proof is incomplete or failed')
  if (!/^sha256:[a-f0-9]{64}$/.test(receipt.containerImageDigest ?? '') || !Number.isFinite(Date.parse(receipt.completedAt)) ||
    !Number.isFinite(Date.parse(receipt.startedAt)) || Date.parse(receipt.completedAt) <= Date.parse(receipt.startedAt))
    throw new Error('Local foundation image or completion evidence is invalid')
  if (!/^[a-f0-9]{40}$/.test(receipt.previousGitSha ?? '') || !receipt.artifacts?.some(artifact => artifact.label === 'upgrade-evidence' && /^[a-f0-9]{64}$/.test(artifact.sha256)))
    throw new Error('Local foundation has no exact previous-schema upgrade evidence')
  return { source: 'local-foundation', status: 'SUCCESS', completedAt: receipt.completedAt, runId: receipt.runId,
    containerImageDigest: receipt.containerImageDigest }
}

export function attestRailwayDeployment({ deployments, service, role, gitSha, ciCompletedAt, verificationCompletedAt }) {
  const candidates = deployments.filter(candidate => candidate?.meta?.commitHash === gitSha)
  if (candidates.some(candidate => !Number.isFinite(Date.parse(candidate.createdAt))))
    throw new Error(`${service} has incomplete deployment creation evidence`)
  const deployment = candidates
    .sort((left, right) => Date.parse(right.createdAt ?? '') - Date.parse(left.createdAt ?? ''))[0]
  if (!deployment) throw new Error(`${service} has no deployment for the exact candidate revision`)
  if (deployment.status !== 'SUCCESS') {
    throw new Error(`${service} candidate deployment is not successful`)
  }
  const transitionedAt = deployment.statusUpdatedAt
  const provenAt = verificationCompletedAt ?? ciCompletedAt
  if (!transitionedAt || !Number.isFinite(Date.parse(provenAt)) || !Number.isFinite(Date.parse(transitionedAt)) || Date.parse(transitionedAt) <= Date.parse(provenAt)) {
    throw new Error(`${service} has no successful ${verificationCompletedAt ? 'post-verification' : 'post-CI'} deployment transition`)
  }
  if (Date.parse(deployment.createdAt) > Date.parse(transitionedAt) || !/^sha256:[a-f0-9]{64}$/.test(deployment.meta.imageDigest ?? ''))
    throw new Error(`${service} has no valid deployment creation time or immutable image digest`)
  return {
    service,
    deploymentId: deployment.id,
    role,
    state: deployment.status,
    gitSha: deployment.meta.commitHash,
    imageDigest: deployment.meta.imageDigest,
    createdAt: deployment.createdAt ?? null,
    transitionedAt,
    transitionSource: 'railway.statusUpdatedAt',
  }
}

function listRailwayDeployments({ service, environment }, readJson) {
  const listed = readJson('railway', ['deployment', 'list', '--service', service, '--environment', environment, '--json'])
  if (!Array.isArray(listed)) throw new Error('Railway deployment list is invalid')
  return listed
}

function readRailwayDeployment(id, gitSha, readJson) {
  const response = readJson('railway', ['api',
    'query FixFlagsReleaseDeployment($id: String!) { deployment(id: $id) { id status createdAt statusUpdatedAt serviceId environmentId canRollback meta } }',
    '--raw-var', `id=${id}`, '--compact'])
  const deployment = response?.data?.deployment
  if (response?.errors?.length || !deployment || deployment.id !== id || deployment.meta?.commitHash !== gitSha)
    throw new Error('Railway deployment evidence identity is invalid')
  return deployment
}

/** The list command omits transition timestamps. Read the exact current deployment
 * through the authenticated provider API instead of substituting metadata updates. */
export function loadRailwayCandidateDeployments({ service, environment, gitSha }, readJson = runJson) {
  return listRailwayDeployments({ service, environment }, readJson)
    .filter(item => item?.meta?.commitHash === gitSha)
    .map(item => readRailwayDeployment(item.id, gitSha, readJson))
}

function assertDeploymentReceipt(receipt) {
  if (!/^[a-f0-9]{40}$/.test(receipt?.gitSha ?? '') || !Array.isArray(receipt.services) ||
    receipt.services.length !== serviceRoles.length ||
    serviceRoles.some(role => receipt.services.filter(service => service?.role === role).length !== 1) ||
    receipt.services.some(service => service.state !== 'SUCCESS' || service.gitSha !== receipt.gitSha ||
      typeof service.deploymentId !== 'string' || !service.deploymentId ||
      !/^sha256:[a-f0-9]{64}$/.test(service.imageDigest ?? '')))
    throw new Error('Release receipt must identify successful exact web and worker images')
}

export function attestRollbackAvailability({ previous, current, environment, services }, readJson = runJson) {
  assertDeploymentReceipt(previous)
  assertDeploymentReceipt(current)
  const deployments = serviceRoles.map(role => {
    const service = services[role]
    const prior = previous.services.find(item => item.role === role)
    const live = current.services.find(item => item.role === role)
    if (prior.service !== service || live.service !== service)
      throw new Error(`${role} receipt does not match the configured Railway service`)

    const listed = listRailwayDeployments({ service, environment }, readJson)
    const active = listed.find(item => item?.status === 'SUCCESS')
    if (active?.id !== live.deploymentId)
      throw new Error(`${role} receipt does not match the active Railway deployment`)

    const activeImage = readRailwayDeployment(live.deploymentId, live.gitSha, readJson)
    const retainedImage = readRailwayDeployment(prior.deploymentId, prior.gitSha, readJson)
    if (activeImage.status !== 'SUCCESS' || activeImage.meta.imageDigest !== live.imageDigest ||
      retainedImage.meta.imageDigest !== prior.imageDigest)
      throw new Error(`${role} Railway image does not match its release receipt`)
    if (!activeImage.serviceId || !activeImage.environmentId || activeImage.serviceId !== retainedImage.serviceId ||
      activeImage.environmentId !== retainedImage.environmentId)
      throw new Error(`${role} previous image belongs to a different Railway service or environment`)
    if (!(Date.parse(retainedImage.createdAt) < Date.parse(activeImage.createdAt)) ||
      typeof retainedImage.canRollback !== 'boolean')
      throw new Error(`${role} Railway rollback evidence is incomplete`)

    return {
      role,
      service,
      serviceId: activeImage.serviceId,
      environmentId: activeImage.environmentId,
      activeDeploymentId: live.deploymentId,
      previousDeploymentId: prior.deploymentId,
      previousImageDigest: prior.imageDigest,
      previousDeploymentStatus: retainedImage.status,
      canRollback: retainedImage.canRollback,
    }
  })
  const [web, worker] = deployments
  if (web.environmentId !== worker.environmentId || web.serviceId === worker.serviceId)
    throw new Error('Web and worker must be separate Railway services in the same environment')
  return {
    schemaVersion: 1,
    kind: 'railway-rollback-availability',
    status: deployments.every(item => item.canRollback) ? 'AVAILABLE' : 'UNAVAILABLE',
    observedAt: new Date().toISOString(),
    environment,
    gitSha: current.gitSha,
    previousGitSha: previous.gitSha,
    services: deployments,
  }
}

export function buildDeploymentAttestation({ gitSha, repository, checkRuns, localFoundation, deploymentsByRole }) {
  if (!/^[a-f0-9]{40}$/.test(gitSha)) throw new Error('Candidate revision must be a full Git SHA')
  const verification = localFoundation ? attestLocalFoundation(localFoundation, gitSha) : { source: 'github-checks', ...attestSuccessfulChecks(checkRuns) }
  const services = serviceRoles.map((role) => {
    const input = deploymentsByRole[role]
    if (!input) throw new Error(`${role} Railway deployment evidence is missing`)
    return attestRailwayDeployment({
      deployments: input.deployments,
      service: input.service,
      role,
      gitSha,
      verificationCompletedAt: verification.completedAt,
    })
  })
  return {
    schemaVersion: localFoundation ? 3 : 2,
    gitSha,
    repository,
    ...(localFoundation ? { verification } : { ci: verification }),
    services,
  }
}

function readPrivateReceipt(file) {
  const stat = lstatSync(file)
  if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw new Error('Release receipt must be a private regular file')
  return readFileSync(file)
}

function writePrivateReceipt(file, evidence) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  chmodSync(file, 0o600)
}

function main([command, previousFile, currentFile, outputFile, ...extra]) {
  const environment = process.env.RELEASE_RAILWAY_ENVIRONMENT || 'production'
  const services = {
    web: process.env.RELEASE_RAILWAY_WEB_SERVICE || 'FixFlags',
    worker: process.env.RELEASE_RAILWAY_WORKER_SERVICE || 'FixFlags Worker',
  }
  if (command === 'rollback-availability' && previousFile && currentFile && outputFile && extra.length === 0) {
    const evidence = attestRollbackAvailability({
      previous: JSON.parse(readPrivateReceipt(previousFile)),
      current: JSON.parse(readPrivateReceipt(currentFile)),
      environment,
      services,
    })
    writePrivateReceipt(outputFile, evidence)
    console.log(`Railway rollback images ${evidence.status} for ${evidence.previousGitSha.slice(0, 8)}`)
    if (evidence.status === 'UNAVAILABLE') process.exitCode = 1
    return
  }
  if (command) throw new Error('Usage: release-deployment-attestation.mjs rollback-availability <previous> <current> <output>')
  const target = process.env.RELEASE_DEPLOYMENT_EVIDENCE_FILE
  if (!target) throw new Error('RELEASE_DEPLOYMENT_EVIDENCE_FILE is required')
  const gitSha = currentGitSha()
  const repository = process.env.RELEASE_GITHUB_REPOSITORY || 'saadbenryane/FixFlags'
  const proofSource = process.env.RELEASE_DEPLOYMENT_PROOF ?? 'local-foundation'
  if (!['local-foundation', 'github-checks'].includes(proofSource)) throw new Error('Unknown deployment proof source')
  let localFoundation
  let foundationHash
  if (proofSource === 'local-foundation') {
    const file = process.env.RELEASE_FOUNDATION_RECEIPT_FILE ?? path.join(path.dirname(target), 'foundation.json')
    const bytes = readPrivateReceipt(file)
    localFoundation = JSON.parse(bytes.toString('utf8'))
    foundationHash = createHash('sha256').update(bytes).digest('hex')
  }
  const checkRunPages = proofSource === 'github-checks' ? runJson('gh', [
    'api',
    '--paginate',
    '--slurp',
    `repos/${repository}/commits/${gitSha}/check-runs?per_page=100`,
  ]) : []
  const checkRuns = checkRunPages.flatMap((page) => page.check_runs ?? [])
  const evidence = buildDeploymentAttestation({
    gitSha,
    repository,
    checkRuns,
    localFoundation,
    deploymentsByRole: Object.fromEntries(Object.entries(services).map(([role, service]) => [
      role, { service, deployments: loadRailwayCandidateDeployments({ service, environment, gitSha }) },
    ])),
  })
  if (foundationHash) evidence.verification.receiptSha256 = foundationHash
  writePrivateReceipt(target, evidence)
  console.log(`Deployment attestation PASS for ${gitSha.slice(0, 8)}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
