import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function writeNextTypeScriptConfig(projectDirectory, distDir) {
  const base = join(projectDirectory, 'tsconfig.json')
  const project = JSON.parse(readFileSync(base, 'utf8'))
  const file = join(distDir, 'cache', 'tsconfig.json')
  const absoluteFile = join(projectDirectory, file)
  const inProject = pattern => join(projectDirectory, pattern)

  // next-env.d.ts can point to another build. Load Next's ambient types and
  // this build's generated route types directly.
  const config = {
    extends: base,
    compilerOptions: { types: ['node', 'next', 'next/image-types/global'] },
    include: [...project.include.filter(pattern => !pattern.startsWith('.next') && pattern !== 'next-env.d.ts'),
      join(distDir, 'types', '**/*.ts')].map(inProject),
    exclude: [...project.exclude, 'next-env.d.ts'].map(inProject),
  }

  mkdirSync(dirname(absoluteFile), { recursive: true })
  writeFileSync(absoluteFile, JSON.stringify(config, null, 2))
  return file
}
