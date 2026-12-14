import { z } from 'zod'
import { missingDestination } from '@/lib/audit/checks/missing-destination'
import { originalDestinationContexts, publicLinkContext, PUBLIC_LINK_VERIFICATION_RULE } from '@/lib/audit/checks/destination-evidence'
import { filename, revision } from './release-contract'

const comparison = z.object({
  status: z.literal('ahead'), total_commits: z.number().int().positive().max(250),
  merge_base_commit: z.object({ sha: revision }),
  files: z.array(z.object({ filename, patch: z.string().max(100000).optional() })).max(299),
})

// An unreadable comparison is different from a completed search with no matches.
export function matchingFiles(raw: unknown, base: string, paths: string[], directory = '') {
  const parsed = comparison.safeParse(raw)
  if (!parsed.success || parsed.data.merge_base_commit.sha !== base) return null
  const matches = new Set<string>()
  for (const file of parsed.data.files) {
    if (directory && !file.filename.startsWith(directory + '/')) continue
    if (!/\.(tsx?|jsx?|vue|html?|svelte|astro|php|erb)$/i.test(file.filename) ||
        /(^|\/)(__tests__|spec|tests?|fixtures|dist|vendor|node_modules)\/|\.(spec|test)\./i.test(file.filename)) continue
    if (!file.patch) return null
    const delta = new Map<string, number>()
    for (const line of file.patch.split('\n')) {
      if (!/^[+-]/.test(line) || line.startsWith('+++') || line.startsWith('---')) continue
      for (const [, path] of line.matchAll(/(?:^|\s)(?:href|action|to)\s*=\s*\{?\s*["'](\/[^"'?#\s]+)["']/g)) {
        if (paths.includes(path)) delta.set(path, (delta.get(path) ?? 0) + (line[0] === '+' ? 1 : -1))
      }
    }
    if ([...delta.values()].some(count => count > 0)) matches.add(file.filename)
  }
  return [...matches].slice(0, 5)
}

type LinkEvidence = { evidence: string; pageUrl: string | null; verificationRule: string | null; evidenceTargets: unknown }

// Display URLs lose their query string. Require the original measurement identity
// before interpreting a displayed path as a literal link in the source code.
export function failedLinkPaths(rows: LinkEvidence[], origin: string) {
  const paths = new Set<string>()
  for (const row of rows) {
    if (!row.pageUrl || !URL.canParse(row.pageUrl) || new URL(row.pageUrl).origin !== origin) continue
    const contexts = originalDestinationContexts([row], row.pageUrl, PUBLIC_LINK_VERIFICATION_RULE)
    for (const entry of row.evidence.split('; ')) {
      const destination = missingDestination(entry, origin)
      if (!destination?.plain || destination.path === '/' || destination.path.startsWith('//')) continue
      if (contexts.includes(publicLinkContext(row.pageUrl, origin + destination.path))) paths.add(destination.path)
    }
  }
  return [...paths]
}
