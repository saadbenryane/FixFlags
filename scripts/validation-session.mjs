import { execFileSync, spawn } from 'node:child_process'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
const PROJECT = 'c7d6f183-1385-4803-b2db-94eb663eb147'
const ENVIRONMENT = 'public-validation'
const ALLOWED = new Set(['Validation-Web', 'Validation-Worker', 'Validation-Target', 'Postgres-wXo2', 'Redis-ie4W', 'Redis-peQ7', 'Redis-SrYZ'])
const APP_SERVICES = new Set(['Validation-Web', 'Validation-Worker', 'Validation-Target'])
const STARTING = new Set(['QUEUED', 'WAITING', 'NEEDS_APPROVAL', 'INITIALIZING', 'BUILDING', 'DEPLOYING'])
const TERMINAL = new Set(['REMOVED', 'FAILED', 'CRASHED', 'SKIPPED'])
const deploymentFields = 'id serviceId environmentId status deploymentStopped'

export function resolveValidationDependencies({ name, saved, references = {}, rendered = {}, privateDomains }) {
  const names = new Set()
  const variables = Object.fromEntries(Object.entries(saved).map(([key, value]) => {
    if (typeof value !== 'string' || !value.includes('${{')) return [key, value]
    const resolved = rendered[key]
    if (references[key] !== value || typeof resolved !== 'string' || resolved.includes('${{'))
      throw new Error(`${name} has a saved reference that cannot be resolved from its current settings`)
    for (const [, dependency] of value.matchAll(/\$\{\{([^.}]+)\./g)) names.add(dependency)
    return [key, resolved]
  }))
  function serviceAt(hostname) {
    const service = privateDomains.get(hostname.toLowerCase().replace(/\.$/, ''))
    if (!service || !ALLOWED.has(service)) throw new Error(`${name} refers to a private endpoint outside public validation`)
    return service
  }
  for (const value of Object.values(variables)) {
    if (typeof value !== 'string' || !URL.canParse(value)) continue
    const { hostname } = new URL(value)
    if (/\.railway\.internal\.?$/i.test(hostname)) names.add(serviceAt(hostname))
  }
  if (APP_SERVICES.has(name)) {
    if (!URL.canParse(variables.DATABASE_URL)) throw new Error(`${name} requires its isolated validation database`)
    const database = new URL(variables.DATABASE_URL)
    const databaseName = database.pathname.slice(1)
    const releaseTarget = databaseName === 'fixflags_release_target'
    const isolatedDatabase = name === 'Validation-Target' ? releaseTarget : !releaseTarget && /(?:release|test)/.test(databaseName)
    if (!isolatedDatabase || !['postgres:', 'postgresql:'].includes(database.protocol) || serviceAt(database.hostname) !== 'Postgres-wXo2')
      throw new Error(`${name} requires its isolated validation database`)
    if (name !== 'Validation-Target') {
      if (!URL.canParse(variables.REDIS_URL)) throw new Error(`${name} requires isolated validation Redis`)
      const redis = new URL(variables.REDIS_URL)
      if (!['redis:', 'rediss:'].includes(redis.protocol) || !serviceAt(redis.hostname).startsWith('Redis-'))
        throw new Error(`${name} requires isolated validation Redis`)
    }
  }
  // The hosted Web health check waits for an accepting worker and a browser probe.
  if (name === 'Validation-Web') names.add('Validation-Worker')
  return [...names].filter(dependency => !['shared', 'self', name].includes(dependency))
}

/** Own only services started here. Failure and signals share the same cleanup. */
export async function runValidationSession({ names, inspect, dependencies, start, wait, stop, command }) {
  if (!names.length || names.some(name => !ALLOWED.has(name))) throw new Error('Choose explicit public-validation services')
  const before = await inspect(), order = [], visiting = new Set()
  const visit = async name => {
    if (order.includes(name)) return
    if (visiting.has(name)) throw new Error('Validation dependency cycle')
    if (!ALLOWED.has(name)) throw new Error('A validation service refers to an external service')
    if (!before[name] || before[name].busy || !before[name].parked) throw new Error(`${name} is already running, starting or missing a parked deployment`)
    visiting.add(name)
    for (const dependency of await dependencies(name, before[name].parked)) await visit(dependency)
    visiting.delete(name); order.push(name)
  }
  for (const name of names) await visit(name)
  const started = []
  try {
    for (const name of order) {
      const state = (await inspect())[name]
      if (!state || state.busy || state.latest.id !== before[name].latest.id || state.parked !== before[name].parked)
        throw new Error(`${name} changed before startup. Check its owner before retrying.`)
      const id = await start(name, state.parked)
      started.push({ name, id })
      await wait(name, id)
    }
    return await command()
  } finally {
    const failures = []
    for (const { name, id } of started.reverse()) {
      try { await stop(name, id) } catch { failures.push(`${name} (${id})`) }
    }
    if (failures.length) throw new Error('Validation cleanup needs attention: ' + failures.join(', '))
  }
}

function api(query, variables = {}) {
  try {
    const output = execFileSync('railway', ['api', query, '--variables', JSON.stringify(variables), '--compact'],
      { timeout: 20_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    const result = JSON.parse(output.split('\n')[0])
    if (result.errors?.length || !result.data) throw new Error()
    return result.data
  } catch {
    throw new Error('Railway did not confirm the requested operation')
  }
}
async function inventory() {
  const data = api('query($id:String!){project(id:$id){environments{edges{node{id name serviceInstances{edges{node{serviceId serviceName latestDeployment{id status deploymentStopped} activeDeployments{id status deploymentStopped}}}}}}}}}', { id: PROJECT })
  const environment = data.project.environments.edges.find(({ node }) => node.name === ENVIRONMENT)?.node
  if (!environment) throw new Error('Validation environment unavailable')
  return { id: environment.id, services: Object.fromEntries(environment.serviceInstances.edges.map(({ node: s }) => [s.serviceName, {
    id: s.serviceId, latest: s.latestDeployment,
    parked: s.activeDeployments.find(deployment => deployment.status === 'SUCCESS' && deployment.deploymentStopped)?.id,
    busy: !s.latestDeployment || STARTING.has(s.latestDeployment.status) || s.activeDeployments.some(d => !d.deploymentStopped),
  }])) }
}
function loadPrivateDomains(environment) {
  const domains = new Map()
  const { privateNetworks: networks } = api('query($e:String!){privateNetworks(environmentId:$e){dnsName publicId deletedAt}}', { e: environment.id })
  for (const network of networks.filter(network => !network.deletedAt)) {
    for (const [name, service] of Object.entries(environment.services)) {
      const { privateNetworkEndpoint: endpoint } = api(
        'query($e:String!,$p:String!,$s:String!){privateNetworkEndpoint(environmentId:$e,privateNetworkId:$p,serviceId:$s){dnsName deletedAt syncStatus}}',
        { e: environment.id, p: network.publicId, s: service.id })
      if (endpoint && !endpoint.deletedAt && endpoint.syncStatus === 'ACTIVE')
        domains.set(`${endpoint.dnsName}.${network.dnsName}.internal`.toLowerCase(), name)
    }
  }
  return domains
}
async function main() {
  const separator = process.argv.indexOf('--')
  if (separator < 0 || !process.argv[separator + 1]) throw new Error('Usage: node scripts/validation-session.mjs --service Validation-Web -- <verification command>')
  const { values } = parseArgs({ args: process.argv.slice(2, separator), options: { service: { type: 'string', multiple: true } } })
  const first = await inventory(), envId = first.id
  const domains = loadPrivateDomains(first)
  const readDeployment = (name, id) => {
    const { deployment } = api(`query($id:String!){deployment(id:$id){${deploymentFields}}}`, { id })
    if (deployment.serviceId !== first.services[name].id || deployment.environmentId !== envId)
      throw new Error('Deployment no longer belongs to the validation service')
    return deployment
  }
  let child, interrupted = false
  const onSignal = signal => { interrupted = true; child?.kill(signal) }
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal)
  try {
    const code = await runValidationSession({ names: values.service ?? [], inspect: async () => (await inventory()).services,
      dependencies: async (name, id) => {
        const { deploymentSnapshot: snapshot } = api('query($id:String!){deploymentSnapshot(deploymentId:$id){variables variablesRedacted}}', { id })
        if (!snapshot?.variables || snapshot.variablesRedacted)
          throw new Error(`Railway did not expose the parked configuration for ${name}`)
        const settings = Object.values(snapshot.variables).some(value => typeof value === 'string' && value.includes('${{'))
          ? api('query($p:String!,$e:String!,$s:String!){references:variables(projectId:$p,environmentId:$e,serviceId:$s,unrendered:true) rendered:variables(projectId:$p,environmentId:$e,serviceId:$s,unrendered:false)}',
            { p: PROJECT, e: envId, s: first.services[name].id }) : {}
        return resolveValidationDependencies({ name, saved: snapshot.variables, ...settings, privateDomains: domains })
      },
      start: async (name, previousId) => {
        if (interrupted) throw new Error('Session interrupted')
        const { deploymentRedeploy: deployment } = api(`mutation($id:String!){deploymentRedeploy(id:$id,usePreviousImageTag:true){${deploymentFields}}}`, { id: previousId })
        if (!deployment.id || deployment.id === previousId || deployment.serviceId !== first.services[name].id || deployment.environmentId !== envId)
          throw new Error(`Railway did not return an owned deployment for ${name}`)
        console.log(`Starting ${name} (${deployment.id})`)
        return deployment.id
      },
      wait: async (name, id) => {
        const deadline = Date.now() + 600_000
        while (Date.now() < deadline && !interrupted) {
          const state = readDeployment(name, id)
          if (state.status === 'SUCCESS' && !state.deploymentStopped) return
          if (TERMINAL.has(state.status)) throw new Error(`Validation service failed: ${name} (${id})`)
          await delay(3000)
        }
        throw new Error(`Validation startup interrupted or timed out: ${name} (${id})`)
      },
      stop: async (name, id) => {
        const state = readDeployment(name, id)
        if (TERMINAL.has(state.status) || (state.deploymentStopped && !STARTING.has(state.status))) return
        if (STARTING.has(state.status)) api('mutation($id:String!){deploymentCancel(id:$id)}', { id })
        else api('mutation($id:String!){deploymentStop(id:$id)}', { id })
        const deadline = Date.now() + 30_000
        do {
          const current = readDeployment(name, id)
          if (TERMINAL.has(current.status) || (current.deploymentStopped && !STARTING.has(current.status))) {
            console.log(`Stopped ${name} (${id})`)
            return
          }
          await delay(2000)
        } while (Date.now() < deadline)
        throw new Error('Railway did not confirm shutdown')
      },
      command: () => new Promise((resolve, reject) => {
        if (interrupted) return reject(new Error('Session interrupted'))
        child = spawn(process.argv[separator + 1], process.argv.slice(separator + 2), { stdio: 'inherit' })
        child.once('error', reject); child.once('exit', code => resolve(code ?? 1))
      }),
    })
    process.exitCode = code
  } finally { process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal) }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  void main().catch(error => { console.error(`${error.message}. Inspect service state before retrying.`); process.exitCode = 1 })
}
