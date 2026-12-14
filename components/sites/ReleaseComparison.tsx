'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { compareResult, releaseDirectory, type CompareResult } from '@/lib/integrations/release-contract'
import { RELEASE_COPY as C } from '@/lib/marketing/copy/release-checks'

type Release = { id: string; revision: string }

function describe(result: CompareResult) {
  if (result.status !== 'compared') return C.reason[result.status]
  if (!result.files.length) return C.noMatch
  return result.markersMatched ? C.matches : C.unverifiedMatches
}

export function ReleaseComparison({ before, after, repository, query, refresh }: {
  before: Release; after: Release; repository: string; query: string; refresh: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [directory, setDirectory] = useState('')
  const [feedback, setFeedback] = useState('')
  const [result, setResult] = useState<CompareResult | null>(null)
  function reset() {
    setFeedback('')
    setResult(null)
  }
  async function compare() {
    if (busy) return
    reset()
    const folder = releaseDirectory.safeParse(directory.trim())
    if (!folder.success) { setFeedback(C.invalidFolder); return }
    setBusy(true)
    try {
      const res = await fetch('/api/integrations/release/compare' + query, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ directory: folder.data, before: before.id, after: after.id }),
      })
      if (!res.ok) {
        setFeedback(res.status === 429 ? C.rateLimited : res.status === 403 ? C.unavailable : C.compareFailure)
        return
      }
      const response = compareResult.parse(await res.json())
      if (response.status === 'compared' && (response.head !== after.revision || response.base !== before.revision ||
          response.before !== before.id || response.after !== after.id)) setResult({ status: 'stale' })
      else setResult(response)
    } catch { setFeedback(C.compareFailure) } finally { setBusy(false) }
  }
  return <form className="grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); void compare() }}>
    <p className="text-muted-foreground">{C.privacy}</p>
    <label>{C.directory}
      <Input className="mt-1" disabled={busy} value={directory} onChange={event => {
        setDirectory(event.target.value)
        reset()
      }} maxLength={160} placeholder={C.directoryExample} />
    </label>
    <div>{result?.status === 'stale' ? <Button variant="outline" type="button" onClick={refresh}>{C.refresh}</Button>
      : <Button className="h-auto min-h-11 max-w-full whitespace-normal" type="submit" variant="outline" disabled={busy}>{busy ? C.comparing : C.compare}</Button>}</div>
    <p role="status" className="empty:hidden">{result ? describe(result) : feedback}</p>
    {result?.status === 'compared' && result.files.length > 0 && <ul>{result.files.map(file =>
      <li key={file}><a className="inline-block min-h-11 break-all py-2 font-mono underline" target="_blank" rel="noreferrer"
        href={`https://github.com/${repository}/blob/${result.head}/${file.split('/').map(encodeURIComponent).join('/')}`}>{file}</a></li>)}</ul>}
  </form>
}
