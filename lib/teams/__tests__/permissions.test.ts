import { describe, expect, it } from 'vitest'
import { siteCapabilityGrant, siteRoleAllows, teamRoleCanManage, type SiteCapability } from '../permissions'
import { actorScopedIdempotencyKey } from '../access'

const capabilities: SiteCapability[] = ['read_results', 'run_checks', 'verify_fixes', 'manage_site']
const site = { projectId: 'project', userId: 'owner' }

describe('team Site permissions', () => {
  it('keeps management with the owner and nothing for provisional visitors', () => {
    expect(capabilities.filter(capability => siteRoleAllows('owner', capability))).toEqual(capabilities)
    expect(capabilities.filter(capability => siteRoleAllows('member', capability))).toEqual(['read_results', 'run_checks', 'verify_fixes'])
    expect(capabilities.filter(capability => siteRoleAllows('provisional_session', capability))).toEqual([])
  })

  it('runs member work under the Site owner and records the person who asked', () => {
    expect(siteCapabilityGrant({ role: 'member', site }, 'run_checks', 'member'))
      .toEqual({ ok: true, projectId: 'project', actingUserId: 'owner', actorUserId: 'member' })
    expect(siteCapabilityGrant({ role: 'owner', site }, 'manage_site', 'owner'))
      .toEqual({ ok: true, projectId: 'project', actingUserId: 'owner', actorUserId: 'owner' })
  })

  it.each([
    [{ role: 'member', site }, 'manage_site', 'member', { status: 403, reason: 'owner_only' }],
    [{ role: 'member', site: { projectId: 'project', userId: null } }, 'read_results', 'member', { status: 403, reason: 'claim' }],
    [{ role: 'provisional_session', site }, 'read_results', 'visitor', { status: 403, reason: 'claim' }],
    [{ role: 'member', site }, 'read_results', null, { status: 401, reason: 'sign_in' }],
    [{ role: 'visitor', site }, 'read_results', 'someone', { status: 403, reason: 'claim' }],
  ] as const)('refuses %j %s', (decision, capability, viewer, refusal) => {
    expect(siteCapabilityGrant(decision, capability, viewer)).toEqual({ ok: false, ...refusal })
  })

  it('lets only owners and admins manage people', () => {
    expect(teamRoleCanManage('OWNER')).toBe(true)
    expect(teamRoleCanManage('ADMIN')).toBe(true)
    expect(teamRoleCanManage('MEMBER')).toBe(false)
  })

  it('separates two people’s retry keys without changing the owner’s', () => {
    expect(actorScopedIdempotencyKey('owner', 'owner', 'key-1')).toBe('key-1')
    const member = actorScopedIdempotencyKey('member', 'owner', 'key-1')
    expect(member).toMatch(/^team-[a-f0-9]{16}-key-1$/)
    expect(actorScopedIdempotencyKey('other', 'owner', 'key-1')).not.toBe(member)
    expect(actorScopedIdempotencyKey('member', 'owner', undefined)).toBeUndefined()
  })
})
