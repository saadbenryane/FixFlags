import { createServer } from 'node:http'
import { afterAll, describe, expect, it } from 'vitest'
import { getAuditBrowser, closeBrowser } from '../../screenshot'
import { createAuditPage } from '../../browser/page-session'
import { MOBILE_CAPTURE_PROFILE } from '../../browser/capture-profile'
import { collectMobileNavigation } from '../mobile-navigation'
import { mobileNavigationFlags, readMobileNavigationTarget } from '../mobile-navigation-evidence'

const run = process.env.KEYBOARD_BROWSER_REQUIRED === 'true' ? describe : describe.skip
run('native mobile navigation', () => {
  afterAll(closeBrowser)
  it('observes missing and failed openers, working portals, compact navigation and refused mutations', async () => {
    let mode = 'missing', submissions = 0
    const links = Array.from({ length: 6 }, (_, index) => `<a href="/feature-${index}?token=PRIVATE_NAVIGATION_VALUE">Feature ${index}</a>`).join('')
    const server = createServer((request, response) => {
      if (request.url === '/newsletter') { submissions++; response.end('Accepted'); return }
      response.setHeader('content-type', 'text/html')
      const button = ['missing', 'compact', 'wrapped', 'partial'].includes(mode) ? '' : '<button type="button" id="opener" aria-label="Menu" aria-expanded="false"' +
        (mode === 'unbound' || mode === 'unbound-lazy' ? '' : ' aria-controls="navigation"') + '>Menu</button>'
      const panel = mode === 'lazy' || mode === 'unmounted' || mode === 'unbound-lazy' ? ''
        : mode === 'wrapped' ? '<nav id="navigation" style="display:flex;flex-wrap:wrap;max-width:200px">' + links + '</nav>'
        : mode === 'partial' ? '<nav id="navigation"><a href="/one">One</a><a hidden href="/two">Two</a></nav>'
        : mode === 'compact' ? '<nav id="navigation" aria-label="Main"><a href="/one">One</a><a href="/two">Two</a></nav>'
        : '<' + (mode === 'portal' ? 'div' : 'nav') + ' id="navigation" aria-label="Main" hidden>' + links + '</' + (mode === 'portal' ? 'div' : 'nav') + '>'
      const switcher = mode === 'compact' ? '<nav aria-label="View"><button>Overview</button><button>Details</button></nav>' : ''
      response.end('<html><head><title>Useful website service</title><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
        '<body><header>' + button + (mode === 'portal' ? '' : panel) + '</header>' + switcher + (mode === 'portal' ? panel : '') +
        '<main><h1>Useful service for teams</h1><p>Review useful public information and choose the feature you need.</p></main>' +
        '<script>document.getElementById("opener")?.addEventListener(' + JSON.stringify(mode === 'touch-only' ? 'touchstart' : 'click') + ',()=>{' +
        (mode === 'mutation' ? 'fetch("/newsletter",{method:"POST",body:"probe"});' : '') +
        (mode === 'lazy' ? 'let panel=document.getElementById("navigation");if(!panel){panel=document.createElement("div");panel.id="navigation";panel.innerHTML=' + JSON.stringify(links) + ';document.body.append(panel)}else{panel.hidden=!panel.hidden}document.getElementById("opener").setAttribute("aria-expanded",String(!panel.hidden));' : '') +
        (mode === 'healthy' || mode === 'portal' || mode === 'mutation' || mode === 'touch-only' ? 'const p=document.getElementById("navigation");p.hidden=!p.hidden;document.getElementById("opener").setAttribute("aria-expanded",String(!p.hidden));' : '') +
        '})</script></body></html>')
    })
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port
    try {
      for (const phase of ['missing', 'noop', 'unmounted', 'healthy', 'touch-only', 'portal', 'lazy', 'compact', 'wrapped', 'partial', 'unbound', 'unbound-lazy', 'mutation']) {
        mode = phase
        const session = await createAuditPage(await getAuditBrowser(), url, { profile: MOBILE_CAPTURE_PROFILE, allowLocalhost: true, journeySafe: true, deadline: Date.now() + 10_000 })
        try {
          const observed = await collectMobileNavigation(session.page, Date.now() + 6000, { refusalCount: () => session.safetyRestrictions.length })
          const flags = mobileNavigationFlags(observed.observations, url)
          expect(observed.applicable, phase).toBe(true)
          if (phase === 'compact') expect(observed.observations).toHaveLength(1)
          if (phase === 'missing' || phase === 'partial' || phase === 'noop' || phase === 'unmounted') expect(flags, phase).toHaveLength(1)
          else expect(flags, phase).toEqual([])
          expect(observed.complete, phase).toBe(!['unbound', 'unbound-lazy', 'mutation'].includes(phase))
          if (['healthy', 'touch-only', 'portal', 'lazy', 'compact', 'wrapped'].includes(phase)) expect(observed.observations[0].opened, phase).toBe(true)
          expect(await session.page.evaluate(() => navigator.maxTouchPoints > 0)).toBe(true)
          expect(JSON.stringify(observed), phase).not.toContain('PRIVATE_NAVIGATION_VALUE')
        } finally { session.disposeNetwork(); await session.page.context().close() }
      }
      expect(submissions).toBe(0)
    } finally {
      server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
  }, 35_000)

  it('observes the drawer bound on open and verifies it through the original button', async () => {
    let mode: 'hidden-link' | 'repaired' | 'unbound' = 'hidden-link', mounts = 0
    const server = createServer((_request, response) => {
      const dialogId = 'mounted-drawer-' + ++mounts
      const drawer = '<div role="dialog" id="' + dialogId + '"><nav aria-label="Main menu">' +
        '<a href="/pricing">Pricing</a><a href="/support"' + (mode === 'hidden-link' ? ' hidden' : '') + '>Support</a></nav></div>'
      response.setHeader('content-type', 'text/html')
      response.end('<!doctype html><html><head><title>Useful service</title><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
        '<body><header><nav style="display:none"><a href="/desktop-only">Desktop help</a></nav>' +
        '<button type="button" id="opener" aria-label="Open menu" aria-haspopup="dialog" aria-expanded="false">Menu</button></header>' +
        '<main><h1>Useful service for teams</h1><p>Explore our plans and support options.</p></main>' +
        '<script>const button = document.getElementById("opener"); button.addEventListener("click", () => setTimeout(() => {' +
        'document.body.insertAdjacentHTML("beforeend", ' + JSON.stringify(drawer) + ');' +
        'button.setAttribute("aria-expanded", "true"); button.setAttribute("aria-label", "Close");' +
        'button.setAttribute("aria-controls", ' + JSON.stringify(mode === 'unbound' ? 'different-panel' : dialogId) + ');' +
        'document.querySelector("header").setAttribute("aria-hidden", "true");' +
        '}, 100));</script></body></html>')
    })
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port
    async function observe(selectors?: string[]) {
      const session = await createAuditPage(await getAuditBrowser(), url, { profile: MOBILE_CAPTURE_PROFILE, allowLocalhost: true,
        journeySafe: true, deadline: Date.now() + 10_000 })
      try { return await collectMobileNavigation(session.page, Date.now() + 6_000, { selectors }) }
      finally { session.disposeNetwork(); await session.page.context().close() }
    }
    try {
      const failure = await observe()
      expect(failure.observations).toMatchObject([{ selector: '#opener', complete: true, opened: false,
        links: [{ label: 'Pricing', reachable: true }, { label: 'Support', reachable: false }] }])
      const flags = mobileNavigationFlags(failure.observations, url)
      expect(flags).toHaveLength(1)
      const target = readMobileNavigationTarget(flags[0].evidenceTargets?.[0])
      expect(target?.selector).toBe('#opener')
      mode = 'repaired'
      const verified = await observe([target!.selector])
      expect(verified).toMatchObject({ applicable: true, complete: true, observations: [{ selector: target!.selector,
        context: target!.context, opened: true, links: [{ reachable: true }, { reachable: true }] }] })
      expect(verified.observations[0].links.map(link => link.identity)).toEqual(target!.members)
      mode = 'unbound'
      const unconfirmed = await observe([target!.selector])
      expect(unconfirmed).toMatchObject({ applicable: true, complete: false,
        observations: [{ opened: false, complete: false, links: [] }] })
      expect(mobileNavigationFlags(unconfirmed.observations, url)).toEqual([])
    } finally {
      server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
  }, 25_000)
})
