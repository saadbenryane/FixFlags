/** Decode one recorded observation. Never expose credentials, query values or fragments. */
export function missingDestination(evidence: string, origin: string) {
  const match = /^(https?:\/\/[^\s]+) \((not_found (?:404|410)|render_error 200)\)$/.exec(evidence)
  if (!match || match[1].length >= 500 || !URL.canParse(match[1])) return
  const url = new URL(match[1])
  if (url.origin !== origin || url.username || url.password) return
  return { path: url.pathname, status: Number(match[2].slice(-3)), plain: !url.search && !url.hash }
}
