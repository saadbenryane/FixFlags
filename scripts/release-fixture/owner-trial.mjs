import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

// One moderator-controlled process per owner. No remote state changes or accounts.
const modes = ['missing', 'restored', 'soft404', 'redirect', 'removed', 'changed', 'interrupted']
function page(title, content, status = 200) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title} | Summit</title><meta name="description" content="Plan hikes and share route notes with your group using Summit.">
    <style>body{background:#f5f6f0;color:#15382e;font:1.125rem/1.6 system-ui;margin:0}
    main{margin:8vh auto;max-width:32rem;padding:1.5rem}h1{line-height:1.1}
    a{display:inline-block;padding:.75rem 1.25rem;background:#15382e;color:white;border-radius:.5rem}
    a:focus-visible{outline:3px solid #1459b8;outline-offset:4px}</style></head>
    <body><main><strong>Summit</strong><h1>${title}</h1>${content}</main></body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}

export function trialResponse(path, mode) {
  if (!modes.includes(mode)) throw new Error('Unknown owner trial mode')
  if (path === '/pricing' || path === '/') {
    const action = mode === 'removed' ? '' : `<a href="${mode === 'changed' ? '/register' : '/signup'}">Get started</a>`
    return page('Group pricing', `<p>Plan hikes together, save routes and share trip notes with up to ten people.</p>
      <p><strong>$12 per group per month</strong></p><p>Try Summit free for 14 days. No credit card required.</p>${action}`)
  }
  if (path === '/signup' && mode === 'interrupted') return null
  if (path === '/signup' && mode === 'redirect')
    return new Response(null, { status: 302, headers: { location: '/register', 'cache-control': 'no-store' } })
  if (path === '/register' || (path === '/signup' && mode === 'restored'))
    return page('Create your Summit account', '<p>Your group plan starts with a 14-day trial.</p><p>This demonstration ends here. No account will be created.</p>')
  return page('Page not found', '<p>We couldn’t find this page.</p>', path === '/signup' && mode === 'soft404' ? 200 : 404)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let mode = 'missing'
  const server = createServer(async (request, response) => {
    if (!['GET', 'HEAD'].includes(request.method)) return response.writeHead(405, { allow: 'GET, HEAD' }).end()
    const result = trialResponse(request.url.split('?')[0], mode)
    if (!result) return response.destroy()
    response.writeHead(result.status, Object.fromEntries(result.headers))
    response.end(request.method === 'HEAD' ? undefined : await result.text())
  })
  server.listen(Number(process.argv[2] ?? 0), '127.0.0.1', () => {
    console.log(`http://127.0.0.1:${server.address().port}/pricing starts missing. Choose ${modes.join(', ')}.`)
  })
  createInterface({ input: process.stdin }).on('line', line => {
    if (!modes.includes(line.trim())) return console.error('Unknown mode. No change.')
    mode = line.trim()
    console.log(new Date().toISOString(), mode)
  }).on('close', () => server.close())
}
