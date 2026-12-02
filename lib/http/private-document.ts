const privatePaths = ['/share', '/reset-password', '/cli/authorize', '/sites', '/report', '/join']
const authContinuationPaths = ['/sign-in', '/sign-up', '/two-factor', '/post-login']

export function isPrivateDocumentPath(pathname: string): boolean {
  if (pathname.startsWith('/compare/') && pathname !== '/compare/') return true
  return privatePaths.some(path => pathname === path || pathname.startsWith(`${path}/`))
}

export function isWaitlistPath(pathname: string): boolean {
  return pathname === '/waitlist' || pathname.startsWith('/waitlist/')
}

export function isAuthContinuationPath(pathname: string): boolean {
  return authContinuationPaths.some(path => pathname === path || pathname === `${path}/`)
}

export function carriesPrivateContinuation(pathname: string, params: Pick<URLSearchParams, 'getAll'>): boolean {
  if (isWaitlistPath(pathname)) return params.getAll('code').length > 0
  if (!isAuthContinuationPath(pathname)) return false
  const base = 'https://auth-continuation.invalid'
  return params.getAll('next').some(next => {
    if (!next.startsWith('/') || !URL.canParse(next, base)) return false
    const target = new URL(next, base)
    return target.origin === base && isPrivateDocumentPath(target.pathname)
  })
}
