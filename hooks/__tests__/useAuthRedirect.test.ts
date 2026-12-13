import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  buildPostLoginQuery,
  postAuthDestination,
  sanitizeFunnelFrom,
  sanitizeNextPath,
} from '@/hooks/useAuthRedirect'

describe('auth redirect helpers', () => {
  it('always routes through /post-login so claim runs before next', () => {
    assert.equal(buildPostLoginQuery(null, null, null), '/post-login')
    assert.equal(
      buildPostLoginQuery('/report/abc', null, 'report'),
      '/post-login?next=%2Freport%2Fabc&from=report'
    )
    assert.ok(buildPostLoginQuery('/dashboard', 'BUILDER', 'pricing').startsWith('/post-login?'))
    assert.ok(!buildPostLoginQuery('/report/abc', null, null).startsWith('/report/'))
  })

  it('rejects open redirects in next', () => {
    assert.equal(sanitizeNextPath('https://evil.example'), null)
    assert.equal(sanitizeNextPath('//evil.example'), null)
    for (const path of ['/\\evil.example', '/%5cevil.example', '/%2f%2fevil.example', '/\nevil.example'])
      assert.equal(sanitizeNextPath(path), null)
    assert.equal(sanitizeNextPath('/report/abc'), '/report/abc')
    assert.equal(sanitizeNextPath('/sites/owned/flags/captured?category=search#evidence'), '/sites/owned/flags/captured?category=search#evidence')
  })

  it('returns to the claimed report or the URL-first dashboard', () => {
    assert.equal(postAuthDestination('/report/abc'), '/report/abc')
    assert.equal(postAuthDestination(null), '/dashboard?entry=login')
    assert.equal(postAuthDestination('//evil.example'), '/dashboard?entry=login')
  })

  it('only keeps known funnel sources', () => {
    assert.equal(sanitizeFunnelFrom('report'), 'report')
    assert.equal(sanitizeFunnelFrom('unknown'), null)
  })
})
