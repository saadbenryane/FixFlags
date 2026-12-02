import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'
import { assessPostgresVolume, type PostgresVolumeAssessment } from '../lib/health/postgres-volume'

const run = promisify(execFile)
const projectInventory = z.object({
  data: z.object({
    project: z.object({
      name: z.literal('FixFlags'),
      environments: z.object({
        pageInfo: z.object({ hasNextPage: z.boolean() }),
        edges: z.array(z.object({
          node: z.object({
            id: z.string().min(1), name: z.string(), deletedAt: z.string().nullable(), isEphemeral: z.boolean(),
          }),
        })),
      }),
    }),
  }),
})
const volumeInventory = z.object({
  data: z.object({
    environment: z.object({
      name: z.literal('production'),
      volumeInstances: z.object({
        pageInfo: z.object({ hasNextPage: z.boolean() }),
        edges: z.array(z.object({
          node: z.object({
            id: z.string().min(1), volumeId: z.string().min(1), externalId: z.string().min(1).nullable(),
            sizeMB: z.number().positive(), state: z.string().nullable(), serviceId: z.string().nullable(),
            isPendingDeletion: z.boolean(), deletedAt: z.string().nullable(),
          }),
        })),
      }),
      serviceInstances: z.object({
        pageInfo: z.object({ hasNextPage: z.boolean() }),
        edges: z.array(z.object({
          node: z.object({ serviceId: z.string().min(1), serviceName: z.string() }),
        })),
      }),
    }),
  }),
})
const diskMetrics = z.object({ data: z.object({ metrics: z.unknown() }) })

async function readProviderJson(query: string, variables: Record<string, string>): Promise<unknown> {
  try {
    const { stdout } = await run('railway', ['api', '--variables', JSON.stringify(variables), query], {
      timeout: 15_000,
      maxBuffer: 1024 * 1024,
    })
    return JSON.parse(stdout) as unknown
  } catch {
    return undefined
  }
}

async function readProductionVolume(project: string): Promise<PostgresVolumeAssessment> {
  const projectResponse = await readProviderJson(`query FixFlagsProject($project:String!) {
    project(id:$project) { name environments(first:50) {
      pageInfo { hasNextPage }
      edges { node { id name deletedAt isEphemeral } }
    } }
  }`, { project })
  if (projectResponse === undefined) return { status: 'unknown', reason: 'inventory_unavailable' }
  const parsedProject = projectInventory.safeParse(projectResponse)
  if (!parsedProject.success) return { status: 'unknown', reason: 'invalid_inventory' }
  const environments = parsedProject.data.data.project.environments
  const production = environments.edges.filter(({ node }) => node.name === 'production' && !node.isEphemeral && node.deletedAt === null)
  if (environments.pageInfo.hasNextPage || production.length !== 1) return { status: 'unknown', reason: 'volume_unconfirmed' }
  const env = production[0]!.node.id

  const volumeResponse = await readProviderJson(`query FixFlagsMountedPostgres($project:String!, $env:String!) {
    environment(id:$env,projectId:$project) { name
      serviceInstances(first:50) { pageInfo { hasNextPage } edges { node { serviceId serviceName } } }
      volumeInstances(first:50) { pageInfo { hasNextPage } edges { node {
        id volumeId externalId serviceId sizeMB state isPendingDeletion deletedAt
      } } }
    }
  }`, { project, env })
  if (volumeResponse === undefined) return { status: 'unknown', reason: 'inventory_unavailable' }
  const parsedVolumes = volumeInventory.safeParse(volumeResponse)
  if (!parsedVolumes.success) return { status: 'unknown', reason: 'invalid_inventory' }
  const { serviceInstances, volumeInstances } = parsedVolumes.data.data.environment
  const postgres = serviceInstances.edges.filter(({ node }) => node.serviceName === 'Postgres')
  if (serviceInstances.pageInfo.hasNextPage || postgres.length !== 1 || volumeInstances.pageInfo.hasNextPage) {
    return { status: 'unknown', reason: 'volume_unconfirmed' }
  }
  const service = postgres[0]!.node.serviceId
  const attached = volumeInstances.edges.filter(({ node }) => node.serviceId === service && !node.isPendingDeletion && node.deletedAt === null)
  const volume = attached[0]?.node
  if (!volume || attached.length !== 1 || volume.state !== 'READY' || !volume.externalId) {
    return { status: 'unknown', reason: 'volume_unconfirmed' }
  }

  const start = new Date(Date.now() - 24 * 60 * 60_000).toISOString()
  const response = await readProviderJson(`query FixFlagsDisk(
    $project:String!, $env:String!, $service:String!, $volume:String!, $external:String!, $start:DateTime!
  ) {
    metrics(projectId:$project, environmentId:$env, serviceId:$service, volumeId:$volume,
      volumeInstanceExternalId:$external, startDate:$start, measurements:[DISK_USAGE_GB],
      groupBy:[VOLUME_ID,VOLUME_INSTANCE_ID], sampleRateSeconds:60) {
      measurement tags { volumeId volumeInstanceId } values { ts value }
    }
  }`, { project, env, service, volume: volume.volumeId, external: volume.externalId, start })
  if (response === undefined) return { status: 'unknown', reason: 'metrics_unavailable' }
  const parsedDisk = diskMetrics.safeParse(response)
  if (!parsedDisk.success) return { status: 'unknown', reason: 'invalid_metrics' }
  return assessPostgresVolume(volume, parsedDisk.data.data.metrics, Date.now())
}

async function main() {
  const projectId = process.argv[2]
  if (process.argv.length !== 3 || !projectId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId)) {
    console.log(JSON.stringify({ status: 'unknown', reason: 'expected_railway_project_uuid' }))
    process.exitCode = 3
    return
  }

  const result = await readProductionVolume(projectId)
  console.log(JSON.stringify(result))
  process.exitCode = { ok: 0, warning: 1, urgent: 2, unknown: 3 }[result.status]
}

void main()
