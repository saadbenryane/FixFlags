import { PUBLIC_LINK_VERIFICATION_RULE, publicLinkContext } from '@/lib/audit/checks/destination-evidence'
import { describe, expect, it } from 'vitest'
import { createHmac } from 'node:crypto'
import { parseReleaseEvent, signedRelease } from '../release-events'
import { failedLinkPaths, matchingFiles } from '../release-comparison'
import { servingEvidence } from '../release-observations'
import { repoName } from '../release-app'

const sha = 'a'.repeat(40)
const raw = { installation: { id: 42 }, repository: { id: 8, full_name: 'acme/store', pushed_at: 1711111111 },
  deployment: { environment: 'production', id: 5, sha },
  deployment_status: { environment_url: 'https://example.com/path?secret=discard', state: 'success', created_at: '2026-01-01T00:01:00Z' } }

describe('deployment evidence', () => {
  it('authenticates the original bytes and confines provider paths', () => {
    const body = Buffer.from('{"a":1}')
    const sig = 'sha256=' + createHmac('sha256', 'fixture').update(body).digest('hex')
    expect(signedRelease(body, sig, 'fixture')).toBe(true)
    expect(signedRelease(Buffer.from('{"a":2}'), sig, 'fixture')).toBe(false)
    expect(signedRelease(body, null, 'fixture')).toBe(false)
    for (const path of ['a/..', 'a/b/c', 'a/b?x', 'user/foo%2fbar']) expect(repoName.safeParse(path).success).toBe(false)
  })
  it('cannot turn a single repository removal into an installation deletion', () => {
    const payload = { installation: { id: 42 }, action: 'removed', repositories_removed: [{ id: 11 }] }
    expect(parseReleaseEvent('installation', payload)).toBeNull()
    expect(parseReleaseEvent('installation_repositories', payload)).toMatchObject({ repositoryIds: ['11'] })
  })
  it('requires production success, discards URL private data and keeps pushes separate', () => {
    const release = parseReleaseEvent('deployment_status', raw)
    expect(release).toMatchObject({ kind: 'release', origin: 'https://example.com', sha, deploymentId: '5' })
    expect(JSON.stringify(release)).not.toContain('discard')
    expect(parseReleaseEvent('push', { ...raw, ref: 'refs/heads/dev', deleted: false, after: sha })).toMatchObject({ kind: 'push' })
    for (const deployment of [{ environment: 'preview' }, { transient_environment: true }, { sha: 'main' }])
      expect(parseReleaseEvent('deployment_status', { ...raw, deployment: { ...raw.deployment, ...deployment } })).toBeNull()
    for (const status of [{ state: 'failed' }, { environment: 'preview' }, { environment_url: 'http://example.com/' }])
      expect(parseReleaseEvent('deployment_status', { ...raw, deployment_status: { ...raw.deployment_status, ...status } })).toBeNull()
  })
  it('accepts only same-origin revision evidence and preserves conflicts across pages', () => {
    const row = { id: 'one', revision: sha, marker: sha, origin: 'https://example.com', finalUrl: 'https://example.com/' }
    expect(servingEvidence([row]).get(row.id)).toBe('matched')
    expect(servingEvidence([{ ...row, finalUrl: 'https://other.example.com/' }, { ...row, marker: 'main' }]).size).toBe(0)
    expect(servingEvidence([{ ...row, marker: 'b'.repeat(40) }, row]).get(row.id)).toBe('different')
  })
  it('only suggests exact links added to relevant files in a forward comparison', () => {
    const origin = 'https://example.com'
    const row = { pageUrl: origin + '/', verificationRule: PUBLIC_LINK_VERIFICATION_RULE,
      evidence: 'https://example.com/quote (not_found 404); https://other.com/cart (not_found 404)',
      evidenceTargets: [{ context: publicLinkContext(origin + '/', origin + '/quote') }] }
    const paths = failedLinkPaths([row], origin)
    expect(failedLinkPaths([{ ...row, evidenceTargets: [{ context: publicLinkContext(origin + '/', origin + '/quote?token=secret') }] }], origin)).toEqual([])
    expect(failedLinkPaths([{ ...row, evidence: 'https://user@example.com/quote (not_found 404)' }], origin)).toEqual([])
    expect(paths).toEqual(['/quote'])
    const result = { status: 'ahead', total_commits: 2, merge_base_commit: { sha }, files: [
      { filename: 'form.tsx', patch: '+<Link href="/quote">Get a quote</Link>' },
      { filename: 'other.tsx', patch: '+<a href="/quoted">' },
      { filename: 'tests/form.tsx', patch: '+<a href="/quote">' },
      { filename: 'reformatted.tsx', patch: '-<a href="/quote">Old</a>\n+<a href="/quote">New</a>' },
      { filename: 'data.tsx', patch: '+<a data-href="/quote">' },
      { filename: 'deleted.tsx', patch: '-<a href="/quote">' },
    ] }
    expect(matchingFiles(result, sha, paths)).toEqual(['form.tsx'])
    expect(matchingFiles(result, sha, paths, 'apps/web')).toEqual([])
    expect(matchingFiles(result, 'c'.repeat(40), paths)).toBeNull()
    expect(matchingFiles({ ...result, status: 'behind' }, sha, paths)).toBeNull()
    expect(matchingFiles({ ...result, files: [{ filename: 'unknown.tsx' }] }, sha, paths)).toBeNull()
    expect(matchingFiles({ ...result, files: Array(300).fill(result.files[0]) }, sha, paths)).toBeNull()
  })
})
