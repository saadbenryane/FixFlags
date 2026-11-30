import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { Audit } from '@prisma/client'

const dbMocks = vi.hoisted(() => ({
  auditFindUnique: vi.fn(),
  shareLinkFindUnique: vi.fn<() => Promise<unknown>>(),
}))

vi.mock('@/lib/db', () => ({
  prisma: {
    audit: { findUnique: dbMocks.auditFindUnique },
    shareLink: {
      findUnique: dbMocks.shareLinkFindUnique,
    },
  },
}))

vi.mock('@/lib/security/share-grant', () => ({
  verifyShareGrant: vi.fn(),
}))

import { verifyShareGrant } from '@/lib/security/share-grant'
import type { ShareGrantClaims } from '@/lib/security/share-grant'
import {
  canAccessAudit,
  canManageAudit,
  canRetryAnonymousAudit,
  resolveAuditAccess,
  resolveReportChatGate,
} from '@/lib/audit/access'

const mockedShareLinkFindUnique = dbMocks.shareLinkFindUnique
const mockedVerifyShareGrant = vi.mocked(verifyShareGrant)

type AuditPick = Pick<Audit, 'id' | 'userId' | 'isPublic' | 'projectId'> & {
  user: { lifecycleStatus: string } | null
}

function makeAudit(overrides: Partial<AuditPick> = {}): AuditPick {
  const source = {
    id: 'audit-1',
    userId: 'user-1',
    isPublic: false,
    projectId: null,
    user: { lifecycleStatus: 'ACTIVE' },
    ...overrides,
  }
  dbMocks.auditFindUnique.mockResolvedValue(source)
  return source
}

function grantClaims(overrides: Partial<ShareGrantClaims> = {}): ShareGrantClaims {
  return {
    v: 1,
    auditId: 'audit-1',
    linkId: 'link-1',
    linkVersion: 1,
    exp: Math.floor(Date.now() / 1000) + 60,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('canAccessAudit', () => {
  it('returns true for public audit', () => {
    expect(canAccessAudit(makeAudit({ isPublic: true }), null)).toBe(true)
  })

  it('does not grant a private unclaimed audit to an arbitrary viewer', () => {
    expect(canAccessAudit(makeAudit({ userId: null, isPublic: false }), null)).toBe(false)
    expect(canAccessAudit(makeAudit({ userId: null, isPublic: false }), { id: 'another-user' })).toBe(false)
  })

  it('returns true when session user owns the audit', () => {
    expect(canAccessAudit(makeAudit({ userId: 'user-1' }), { id: 'user-1' })).toBe(true)
  })

  it('returns false when session user does not own the audit', () => {
    expect(canAccessAudit(makeAudit({ userId: 'user-1' }), { id: 'user-2' })).toBe(false)
  })

  it('returns false for private audit with no session user', () => {
    expect(canAccessAudit(makeAudit({ userId: 'user-1' }), null)).toBe(false)
  })

  it('returns false for private audit with undefined session user', () => {
    expect(canAccessAudit(makeAudit({ userId: 'user-1' }), undefined)).toBe(false)
  })
})

describe('canManageAudit', () => {
  it('returns false when audit has no userId', () => {
    expect(canManageAudit(makeAudit({ userId: null }), { id: 'user-1' })).toBe(false)
  })

  it('returns true when session user owns the audit', () => {
    expect(canManageAudit(makeAudit({ userId: 'user-1' }), { id: 'user-1' })).toBe(true)
  })

  it('returns false when session user does not own the audit', () => {
    expect(canManageAudit(makeAudit({ userId: 'user-1' }), { id: 'user-2' })).toBe(false)
  })

  it('returns false when no session user', () => {
    expect(canManageAudit(makeAudit({ userId: 'user-1' }), null)).toBe(false)
  })

  it('returns false when session user is undefined', () => {
    expect(canManageAudit(makeAudit({ userId: 'user-1' }), undefined)).toBe(false)
  })
})

describe('canRetryAnonymousAudit', () => {
  it('returns false for audit with userId', () => {
    expect(canRetryAnonymousAudit(makeAudit({ userId: 'user-1', isPublic: false }), 'audit-1', ['audit-1'])).toBe(false)
  })

  it('refuses browser retry of a public report even when the signed proof names it', () => {
    expect(canRetryAnonymousAudit(makeAudit({ userId: null, isPublic: true }), 'audit-1', ['audit-1'])).toBe(false)
  })

  it('returns true when anonAuditIds includes the auditId', () => {
    expect(canRetryAnonymousAudit(makeAudit({ userId: null, isPublic: false }), 'audit-1', ['audit-1'])).toBe(true)
  })

  it('returns false when anonAuditIds does not include the auditId', () => {
    expect(canRetryAnonymousAudit(makeAudit({ userId: null, isPublic: false }), 'audit-1', ['audit-2'])).toBe(false)
  })

  it('returns false when anonAuditIds is empty', () => {
    expect(canRetryAnonymousAudit(makeAudit({ userId: null, isPublic: false }), 'audit-1', [])).toBe(false)
  })
})

describe('resolveAuditAccess', () => {
  beforeEach(() => {
    mockedShareLinkFindUnique.mockResolvedValue(null)
    mockedVerifyShareGrant.mockReturnValue(null)
  })

  it('returns owner when session user owns the audit', async () => {
    const result = await resolveAuditAccess(
      makeAudit({ userId: 'user-1' }),
      { id: 'user-1' },
      undefined
    )
    expect(result).toBe('owner')
  })

  it('returns anonymous_teaser when the cookie lists an unclaimed audit', async () => {
    const result = await resolveAuditAccess(
      makeAudit({ userId: null, isPublic: true }),
      null,
      undefined,
      ['audit-1']
    )
    expect(result).toBe('anonymous_teaser')
  })

  it('returns public_viewer for an unclaimed audit without a matching cookie', async () => {
    const result = await resolveAuditAccess(
      makeAudit({ userId: null, isPublic: true }),
      null,
      undefined
    )
    expect(result).toBe('public_viewer')
  })

  it('keeps a private unclaimed audit available to its signed claim holder', async () => {
    expect(await resolveAuditAccess(makeAudit({ userId: null }), null, undefined, ['audit-1']))
      .toBe('anonymous_teaser')
  })

  it.each([null, { id: 'another-user' }])('denies a private unclaimed audit without its claim: %j', async viewer => {
    expect(await resolveAuditAccess(makeAudit({ userId: null }), viewer, undefined, ['other-audit']))
      .toBe('denied')
  })

  it('returns public_viewer when audit is public and the viewer is not the owner', async () => {
    const result = await resolveAuditAccess(
      makeAudit({ userId: 'user-1', isPublic: true }),
      { id: 'user-2' },
      undefined
    )
    expect(result).toBe('public_viewer')
    expect(mockedShareLinkFindUnique).not.toHaveBeenCalled()
  })

  it('returns share_grant for a valid private share link', async () => {
    mockedVerifyShareGrant.mockReturnValue(grantClaims())
    mockedShareLinkFindUnique.mockResolvedValue({
      auditId: 'audit-1',
      version: 1,
      revoked: false,
      expiresAt: null,
    })

    const result = await resolveAuditAccess(
      makeAudit({ userId: 'user-1', isPublic: false }),
      { id: 'user-2' },
      'grant'
    )
    expect(result).toBe('share_grant')
  })

  it('returns denied when share grant verification fails', async () => {
    mockedVerifyShareGrant.mockReturnValue(null)

    const result = await resolveAuditAccess(
      makeAudit({ userId: 'user-1', isPublic: false }),
      { id: 'user-2' },
      'invalid-grant'
    )
    expect(result).toBe('denied')
  })

  it('returns denied when share grant auditId does not match', async () => {
    mockedVerifyShareGrant.mockReturnValue(grantClaims({ auditId: 'other-audit' }))

    const result = await resolveAuditAccess(
      makeAudit({ userId: 'user-1', isPublic: false }),
      { id: 'user-2' },
      'grant'
    )
    expect(result).toBe('denied')
  })

  it('returns denied when share link not found', async () => {
    mockedVerifyShareGrant.mockReturnValue(grantClaims())
    mockedShareLinkFindUnique.mockResolvedValue(null)

    const result = await resolveAuditAccess(
      makeAudit({ userId: 'user-1', isPublic: false }),
      { id: 'user-2' },
      'grant'
    )
    expect(result).toBe('denied')
  })

  it('returns denied when share link auditId does not match', async () => {
    mockedVerifyShareGrant.mockReturnValue(grantClaims())
    mockedShareLinkFindUnique.mockResolvedValue({
      auditId: 'other-audit',
      version: 1,
      revoked: false,
      expiresAt: null,
      audit: { user: { id: 'user-1', role: 'user', plan: 'TEAM', subscriptionStatus: 'ACTIVE' } },
    })

    const result = await resolveAuditAccess(
      makeAudit({ userId: 'user-1', isPublic: false }),
      { id: 'user-2' },
      'grant'
    )
    expect(result).toBe('denied')
  })

  it('returns denied when share link version does not match', async () => {
    mockedVerifyShareGrant.mockReturnValue(grantClaims({ linkVersion: 2 }))
    mockedShareLinkFindUnique.mockResolvedValue({
      auditId: 'audit-1',
      version: 1,
      revoked: false,
      expiresAt: null,
      audit: { user: { id: 'user-1', role: 'user', plan: 'TEAM', subscriptionStatus: 'ACTIVE' } },
    })

    const result = await resolveAuditAccess(
      makeAudit({ userId: 'user-1', isPublic: false }),
      { id: 'user-2' },
      'grant'
    )
    expect(result).toBe('denied')
  })

  it('returns denied when share link is revoked', async () => {
    mockedVerifyShareGrant.mockReturnValue(grantClaims())
    mockedShareLinkFindUnique.mockResolvedValue({
      auditId: 'audit-1',
      version: 1,
      revoked: true,
      expiresAt: null,
      audit: { user: { id: 'user-1', role: 'user', plan: 'TEAM', subscriptionStatus: 'ACTIVE' } },
    })

    const result = await resolveAuditAccess(
      makeAudit({ userId: 'user-1', isPublic: false }),
      { id: 'user-2' },
      'grant'
    )
    expect(result).toBe('denied')
  })

  it('returns denied when share link is expired', async () => {
    mockedVerifyShareGrant.mockReturnValue(grantClaims())
    mockedShareLinkFindUnique.mockResolvedValue({
      auditId: 'audit-1',
      version: 1,
      revoked: false,
      expiresAt: new Date('2020-01-01'),
      audit: { user: { id: 'user-1', role: 'user', plan: 'TEAM', subscriptionStatus: 'ACTIVE' } },
    })

    const result = await resolveAuditAccess(
      makeAudit({ userId: 'user-1', isPublic: false }),
      { id: 'user-2' },
      'grant'
    )
    expect(result).toBe('denied')
  })

  it('returns denied when no session user and audit has userId', async () => {
    mockedVerifyShareGrant.mockReturnValue(null)

    const result = await resolveAuditAccess(
      makeAudit({ userId: 'user-1', isPublic: false }),
      null,
      undefined
    )
    expect(result).toBe('denied')
  })
})

describe('resolveReportChatGate', () => {
  it('lets the owner chat', () => {
    expect(resolveReportChatGate({ accessContext: 'owner', isLoggedIn: true })).toEqual({
      canChat: true,
      gateReason: 'owner',
      canClaim: false,
      claimReason: 'create-account',
    })
  })

  it('opens save-report for a signed-out teaser owner', () => {
    expect(resolveReportChatGate({ accessContext: 'anonymous_teaser', isLoggedIn: false })).toEqual({
      canChat: false,
      gateReason: 'sign-in',
      canClaim: true,
      claimReason: 'save-report',
    })
  })

  it('opens create-account for a signed-out public viewer', () => {
    expect(resolveReportChatGate({ accessContext: 'public_viewer', isLoggedIn: false })).toEqual({
      canChat: false,
      gateReason: 'sign-in',
      canClaim: true,
      claimReason: 'create-account',
    })
  })

  it('locks a signed-in non-owner without a claim dialog', () => {
    expect(resolveReportChatGate({ accessContext: 'public_viewer', isLoggedIn: true })).toEqual({
      canChat: false,
      gateReason: 'owner',
      canClaim: false,
      claimReason: 'create-account',
    })
  })
})
