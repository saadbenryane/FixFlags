import { expect, it } from 'vitest'
import { trialResponse } from '@/scripts/release-fixture/owner-trial.mjs'
import { SIGNUP_EXAMPLE as example } from '@/lib/marketing/copy/signup-example'
import { GETTING_STARTED } from '@/lib/marketing/copy/getting-started'
import { parseMetadataFromHtml } from '../../metadata'
import { openCheckDestination } from '../../open-check'
import { publicLinkUrls } from '../../checks/public-links'
import { scopedAssertionForTarget } from '../../checks/verification'
import { confirmActionFailure, discoveryObservations, planDiscoveryObservations } from '../discovery'

const pricing = 'https://' + example.site
const signup = new URL('/signup', pricing).href

async function inspect(mode: string, auditId = mode) {
  const html = await trialResponse('/pricing', mode)!.text()
  const navigation = { ...parseMetadataFromHtml(html, pricing), complete: true }
  const plan = planDiscoveryObservations({ origin: pricing, ceiling: 4, urls: publicLinkUrls(pricing, navigation),
    sources: [{ url: pricing, navigation }] })
  const open = (url: string) => openCheckDestination(url, { fetchImpl: async requested => {
    let current = new URL(requested)
    let result = trialResponse(current.pathname, mode)
    if (!result) throw new Error('Connection closed')
    if (result.status === 302) {
      current = new URL(result.headers.get('location')!, current)
      result = trialResponse(current.pathname, mode)!
    }
    return Object.defineProperty(result, 'url', { value: current.href })
  } })
  const first = await Promise.all(plan.members.flatMap(m => m.kind === 'destination' ? [open(m.url)] : []))
  const confirmed = await confirmActionFailure(plan.members, first, { origin: pricing, deadline: Date.now() + 5000 }, open)
  const [checked] = discoveryObservations(plan.members, confirmed.results, { auditId, taskId: 'observe-' + auditId, collectedAt: new Date().toISOString() })
  return { ...checked, html, first, attempts: confirmed.attempts }
}

it('demonstrates a repair the public link checker can independently verify', async () => {
  const failure = await inspect('missing')
  expect(failure.first).toMatchObject([{ url: signup, status: 404 }])
  expect(failure.attempts).toBe(1)
  expect(failure.receipt.assertions).toContainEqual(expect.objectContaining({
    linkFailure: { action: example.button, response: { kind: 'not_found', status: 404 } },
  }))
  const flag = failure.flags[0]
  const proof = async (mode: string, id = mode) => {
    const current = await inspect(mode, id)
    if (!['removed', 'changed'].includes(mode)) expect(current.html).toBe(failure.html)
    return scopedAssertionForTarget({ receipt: current.receipt, checkId: flag.checkId, flag })?.assertion.passed
  }
  for (const step of [example.fix.body, example.verified.body, ...GETTING_STARTED.steps.slice(1).map(step => step.description)]) {
    expect(step).toContain('/signup')
    expect(step).not.toContain('/register')
  }
  expect(await proof('restored')).toBe(true)
  expect(await proof('missing', 'recurrence')).toBe(false)
  expect(await proof('soft404')).toBe(false)
  expect(await proof('redirect')).toBe(true)
  for (const mode of ['removed', 'changed', 'interrupted']) expect(await proof(mode)).toBeUndefined()
})
