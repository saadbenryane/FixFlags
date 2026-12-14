import { describe, expect, it, vi } from 'vitest'
import { deployAllowanceReached } from '../deploy-allowance'

const account = { id: 'customer', plan: 'BUILDER', accountPricedSubscription: true, usagePeriodStart: new Date() } as const

describe('Pro automatic checks', () => {
  it('counts integration and deploy requests together across the billing period', async () => {
    const count = vi.fn().mockResolvedValueOnce(4).mockResolvedValueOnce(5)
    const tx = { runRequest: { count } } as never
    expect(await deployAllowanceReached(tx, account, 'DEPLOYMENT')).toBe(false)
    expect(await deployAllowanceReached(tx, account, 'INTEGRATION')).toBe(true)
    expect(count).toHaveBeenCalledWith({ where: { requestedByUserId: account.id,
      source: { in: ['DEPLOYMENT', 'INTEGRATION'] }, requestedAt: { gte: account.usagePeriodStart },
      OR: [{ errorCode: null }, { errorCode: { not: 'MONITORING_ACCESS_ENDED' } }] } })
  })
  it('preserves manual checks, scheduled monitoring and legacy terms', async () => {
    const tx = {} as never
    expect(await deployAllowanceReached(tx, account, 'WEB')).toBe(false)
    expect(await deployAllowanceReached(tx, account, 'WATCH')).toBe(false)
    expect(await deployAllowanceReached(tx, { ...account, accountPricedSubscription: false }, 'DEPLOYMENT')).toBe(false)
  })
})
