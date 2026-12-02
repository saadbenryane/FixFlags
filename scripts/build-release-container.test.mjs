import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import ts from 'typescript'
import { releaseContainerBuildArguments } from './build-release-container.mjs'
import { writeNextTypeScriptConfig } from './next-typescript-config.mjs'

const sha = 'a'.repeat(40)
const settings = {
  NEXT_PUBLIC_APP_URL: 'https://validation.example.com',
  BETTER_AUTH_URL: 'https://validation.example.com',
  NEXT_PUBLIC_GA_ID: 'G-EXAMPLE123',
  RESEND_API_KEY: 'private-provider-key',
  BETTER_AUTH_SECRET: 'private-auth-secret',
}
describe('release image configuration', () => {
  it('checks only the current build route guards and excludes copied output', () => {
    const root = mkdtempSync(join(tmpdir(), 'fixflags-route-types-'))
    try {
      const builds = ['.next', '.next-e2e', '.next-verify', '.next-typecheck']
      const guards = builds.flatMap(directory => [
        `${directory}/types/validator.ts`,
        `${directory}/types/app/api/example/route.ts`,
      ])
      const output = builds.flatMap(directory => [
        `${directory}/standalone/copied.ts`,
        `${directory}/server/generated.ts`,
        `${directory}/cache/generated.ts`,
      ])
      const source = 'app/api/example/route.ts'
      for (const file of [...guards, ...output, source, 'next-env.d.ts', '.next/dev/types/routes.d.ts']) {
        const path = join(root, file)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, 'export {}\n')
      }
      writeFileSync(join(root, 'tsconfig.json'), readFileSync(new URL('../tsconfig.json', import.meta.url)))
      for (const build of builds) {
        const config = join(root, writeNextTypeScriptConfig(root, build))
        const { config: settings } = ts.readConfigFile(config, ts.sys.readFile)
        const parsed = ts.parseJsonConfigFileContent(settings, ts.sys, dirname(config))
        assert.deepEqual(parsed.errors, [])
        const selected = parsed.fileNames.map(file => relative(root, file)).sort()
        assert.deepEqual(selected, [source, ...guards.filter(file => file.startsWith(`${build}/`))].sort())
      }
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
  it('builds the designated public origin and exact revision without secrets', () => {
    const args = releaseContainerBuildArguments(settings, sha)
    assert.ok(args.includes(`GIT_COMMIT_SHA=${sha}`))
    assert.ok(args.includes(`NEXT_PUBLIC_APP_URL=${settings.NEXT_PUBLIC_APP_URL}`))
    assert.ok(args.includes(`NEXT_PUBLIC_GA_ID=${settings.NEXT_PUBLIC_GA_ID}`))
    assert.ok(args.includes('NEXT_PUBLIC_GA_PAGEVIEW_MODE=automatic'))
    assert.ok(!args.join(' ').includes('private-'))
  })
  it('rejects a verification runtime paired with a production build', () => {
    assert.throws(() => releaseContainerBuildArguments({ ...settings, BETTER_AUTH_URL: 'https://fixflags.com' }, sha))
  })
  it('rejects app URLs containing credentials or paths', () => {
    for (const url of ['https://user:password@example.com', 'https://example.com/path', 'https://example.com/?secret=value', 'https://example.com/#settings', 'file:///app'])
      assert.throws(() => releaseContainerBuildArguments({ ...settings, NEXT_PUBLIC_APP_URL: url, BETTER_AUTH_URL: url }, sha))
    assert.throws(() => releaseContainerBuildArguments({ ...settings, BETTER_AUTH_URL: 'https://user:password@validation.example.com' }, sha))
  })
  it('rejects missing or abbreviated source revisions', () => {
    for (const value of [undefined, '', sha.slice(0, 7)])
      assert.throws(() => releaseContainerBuildArguments(settings, value))
  })
  it('permits an environment without analytics and rejects invalid IDs', () => {
    assert.ok(releaseContainerBuildArguments({ ...settings, NEXT_PUBLIC_GA_ID: '' }, sha).includes('NEXT_PUBLIC_GA_ID='))
    assert.throws(() => releaseContainerBuildArguments({ ...settings, NEXT_PUBLIC_GA_ID: 'private-secret' }, sha))
  })
  it('forwards the controlled pageview mode and rejects unsupported values', () => {
    assert.ok(releaseContainerBuildArguments({ ...settings, NEXT_PUBLIC_GA_PAGEVIEW_MODE: 'controlled' }, sha)
      .includes('NEXT_PUBLIC_GA_PAGEVIEW_MODE=controlled'))
    assert.throws(() => releaseContainerBuildArguments({ ...settings, NEXT_PUBLIC_GA_PAGEVIEW_MODE: 'unknown' }, sha))
  })
})
