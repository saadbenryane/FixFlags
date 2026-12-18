import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AUDIT_ERRORS } from '@/lib/marketing/copy-barrel'
import { siteCheckNotice, siteReviewNote } from '@/lib/sites/check-notice'
import { buildCoverageFacts } from '@/lib/sites/coverage'
import { siteCardHealth } from '@/lib/sites/site-health'
import { SITE_BOARD_COPY } from '@/lib/marketing/copy/terminology'

const root = resolve(__dirname, '../../..')

describe('site check notice', () => {
  it('tells the customer a failed check did not finish and can be retried', () => {
    expect(siteCheckNotice({ status: 'FAILED', failureCode: 'SITE_UNREACHABLE' })).toEqual({
      title: AUDIT_ERRORS.checkFailedTitle,
      body: AUDIT_ERRORS.unreachable,
      retry: true,
    })
    expect(siteCheckNotice({ status: 'FAILED', failureCode: 'AUDIT_JOB_LOST' })).toEqual({
      title: 'Check failed',
      body: AUDIT_ERRORS.scannerUnavailable,
      retry: true,
    })
    expect(siteCheckNotice({ status: 'FAILED', failureCode: null })?.body).toBe(AUDIT_ERRORS.generic)
  })

  it('does not describe queued or completed work as a failed check', () => {
    expect(siteCheckNotice({ status: 'QUEUED', failureCode: null })).toBeNull()
    expect(siteCheckNotice({ status: 'CHECKING', failureCode: null })).toBeNull()
    expect(siteCheckNotice({ status: 'COMPLETED', failureCode: 'AI_PROVIDER_NOT_CONFIGURED' })).toBeNull()
    expect(siteCheckNotice({ status: null, failureCode: null })).toBeNull()
  })

  it('limits the review note to saved checks with a known review gap', () => {
    const failureCode = 'AI_PROVIDER_REJECTED'
    expect(siteReviewNote({ status: 'COMPLETED', failureCode })).toBe(AUDIT_ERRORS.aiReviewUnavailable)
    expect(siteReviewNote({ status: 'COMPLETED', failureCode: 'AI_CONTRACT_INVALID' })).toBe(AUDIT_ERRORS.partialAiReviewContract)
    expect(siteReviewNote({ status: 'COMPLETED', failureCode: null })).toBeUndefined()
    for (const status of ['FAILED', 'CHECKING', null]) expect(siteReviewNote({ status, failureCode })).toBeUndefined()
  })

  it('does not call a failed check with no flags a first look', () => {
    const coverage = buildCoverageFacts({
      auditStatus: 'FAILED',
      completedAt: null,
      now: new Date('2026-09-29T12:00:00Z'),
      evidenceCoverage: null,
      flags: [],
    })
    const health = siteCardHealth({
      inFlight: false,
      finished: false,
      hasLastKnown: false,
      flags: [],
      coverage,
    })
    expect(coverage.every((fact) => fact.label === 'Couldn’t verify')).toBe(true)
    expect(health.state).toBe('unknown')
    expect(health.statusLabel).toBe('Couldn’t verify')
    expect(health.answer).toBe('This check did not finish')
    expect(health.answer).not.toMatch(/learning/i)
  })

  it('keeps an open Flag ahead of the failed-check label', () => {
    const health = siteCardHealth({
      inFlight: false,
      finished: false,
      hasLastKnown: false,
      flags: [{ severity: 'IMPORTANT' }],
      coverage: [],
    })
    expect(health.statusLabel).toBe(SITE_BOARD_COPY.flagStatus)
    expect(health.answer).toBe('1 Flag')
  })

  it('keeps Site reads pure and exposes recovery from the worker scheduler', () => {
    const queries = readFileSync(resolve(root, 'lib/sites/application/queries.ts'), 'utf8')
    const board = readFileSync(resolve(root, 'components/sites/SiteBoard.tsx'), 'utf8')
    expect(queries).not.toContain('recoverAuditJobOnPoll')
    const scheduler = readFileSync(resolve(root, 'lib/queue/recovery-scheduler.ts'), 'utf8')
    expect(scheduler).toContain('recoverExpiredSiteRuns')
    expect(queries).toContain('failureCode: audit?.failureCode ?? null')
    expect(board).toContain('siteCheckNotice')
    expect(board).toContain('/api/reports/${view.audit.id}/retry')
  })
})
