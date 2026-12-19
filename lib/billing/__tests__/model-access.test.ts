import { describe, expect, it } from 'vitest'
import { canSpendOnModels, hasPaidModelAccess } from '../model-access'

describe('model access', () => {
  it('requires a current paid subscription and an active account', () => {
    expect(hasPaidModelAccess(null)).toBe(false)
    expect(hasPaidModelAccess({ plan: 'FREE', subscriptionStatus: 'ACTIVE' })).toBe(false)
    for (const plan of ['BUILDER', 'TEAM'] as const) {
      for (const subscriptionStatus of ['NONE', 'TRIALING', 'PAST_DUE', 'CANCELED', 'UNPAID'] as const) {
        expect(hasPaidModelAccess({ plan, subscriptionStatus })).toBe(false)
      }
      expect(canSpendOnModels({ plan, subscriptionStatus: 'ACTIVE', lifecycleStatus: 'ACTIVE' })).toBe(true)
    }
  })
})
