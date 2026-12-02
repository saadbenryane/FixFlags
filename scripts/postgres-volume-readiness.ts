import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { assessPostgresVolume } from '../lib/health/postgres-volume'

const run = promisify(execFile)
async function readProviderJson(args: string[]): Promise<unknown> {
  try {
    const { stdout } = await run('railway', args, {
      timeout: 15_000,
      maxBuffer: 1024 * 1024,
    })
    return JSON.parse(stdout) as unknown
  } catch {
    return undefined
  }
}

async function main() {
  const projectId = process.argv[2]
  if (process.argv.length !== 3 || !projectId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId)) {
    console.log(JSON.stringify({ status: 'unknown', reason: 'expected_railway_project_uuid' }))
    process.exitCode = 3
    return
  }

  const target = ['--project', projectId, '--service', 'Postgres', '--environment', 'production']
  const [inventory, metrics] = await Promise.all([
    readProviderJson(['volume', ...target, 'list', '--json']),
    readProviderJson(['metrics', ...target, '--volume', '--since', '24h', '--raw', '--json']),
  ])
  const result = assessPostgresVolume(inventory, metrics, Date.now())
  console.log(JSON.stringify(result))
  process.exitCode = { ok: 0, warning: 1, urgent: 2, unknown: 3 }[result.status]
}

void main()
