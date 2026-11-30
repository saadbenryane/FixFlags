import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const distDir = '.next-typecheck'
const env = { ...process.env, NEXT_DIST_DIR: distDir }
const next = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url))
const tsc = fileURLToPath(new URL('../node_modules/typescript/lib/tsc.js', import.meta.url))

for (const args of [[next, 'typegen'], [tsc, '--project', `${distDir}/cache/tsconfig.json`, '--incremental', 'false']]) {
  const result = spawnSync(process.execPath, args, { env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
