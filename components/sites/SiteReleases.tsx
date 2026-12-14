'use client'

import Link from 'next/link'
import { ReleaseComparison } from './ReleaseComparison'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatEvidenceTimestamp } from '@/lib/time/format'
import { RELEASE_COPY as C } from '@/lib/marketing/copy/release-checks'

type RecordView = { id: string; revision: string; reportedAt: string; status: string; run?: string; serving?: 'matched' | 'different' }
type Releases = { slug: string | null; binding: null | {
  id: string; repository: string; syncFailed?: boolean; lastPushAt: string | null; lastPushSha: string | null; releases: RecordView[]
} }

function checkStatus(record: RecordView) {
  if (record.run === 'COMPLETED') return C.completed
  if (record.run === 'FAILED' || record.run === 'CANCELLED') return C.failed
  if (record.status === 'pending') return C.pending
  if (record.status === 'skipped') return C.skipped
  if (record.status === 'admitted') return C.admitted
  return C.incomplete
}

export function SiteReleases({ siteId, timeline = false }: { siteId: string; timeline?: boolean }) {
  const [data, setData] = useState<Releases | null>(null)
  const [busy, setBusy] = useState(false)
  const [disconnectState, setDisconnectState] = useState<'ready' | 'confirm' | 'changed'>('ready')
  const cancel = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)
  const [feedback, setFeedback] = useState('')
  const disconnect = useRef<HTMLButtonElement>(null)
  const [version, setVersion] = useState(0)
  const path = '/api/integrations/release'
  const query = '?site=' + encodeURIComponent(siteId)
  function refresh() {
    setDisconnectState('ready')
    setData(null)
    setFeedback('')
    setVersion(value => value + 1)
  }
  useEffect(() => {
    if (disconnectState === 'confirm') cancel.current?.focus()
    else if (returnFocus.current) {
      returnFocus.current = false
      disconnect.current?.focus()
    }
  }, [disconnectState])
  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      try {
        const res = await fetch(path + query, { signal: controller.signal, cache: 'no-store' })
        if (!res.ok) throw new Error()
        const result = await res.json() as Releases
        if (!controller.signal.aborted) {
          setData(result)
          if (!timeline && !result.binding && new URLSearchParams(location.search).get('release') === 'failed') setFeedback(C.failure)
        }
      } catch { if (!controller.signal.aborted) setFeedback(C.loadFailure) }
    }
    void read()
    return () => controller.abort()
  }, [query, timeline, version])
  if (!data) return <div className="flex flex-wrap items-center gap-2 text-sm">
    <p role="status">{feedback || C.loading}</p>
    {feedback && <Button variant="outline" onClick={refresh}>{C.retry}</Button>}
  </div>
  const { slug, binding } = data
  if (!binding && (!slug || timeline)) return feedback ? <p role="status">{feedback}</p> : null
  async function act(action: 'connect' | 'disconnect', repository?: string) {
    if (busy) return
    setBusy(true)
    setFeedback('')
    try {
      const res = await fetch(path + query, {
        method: action === 'disconnect' ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action === 'disconnect' ? { binding: binding?.id } : { repository }),
      })
      if (action === 'disconnect' && res.status === 409) {
        setDisconnectState('changed')
        setFeedback(C.changed)
        return
      }
      if (!res.ok) {
        setFeedback(res.status === 403 ? C.denied : res.status === 400 ? C.invalidRepository : res.status === 429 ? C.rateLimited : C.failure)
        return
      }
      const result = await res.json()
      if (action === 'connect') { location.assign(result.href); return }
      setDisconnectState('ready')
      setData({ binding: null, slug })
      setFeedback(C.removed)
    } catch { setFeedback(C.failure) } finally { setBusy(false) }
  }
  const [after, before] = binding?.releases ?? []
  return <section className="my-4 grid min-w-0 grid-cols-1 gap-3 rounded-card bg-muted/50 p-5 text-sm" aria-label={binding ? C.heading : C.setup}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{binding ? C.heading : C.setup}</h3>
      {timeline && <Button variant="ghost" size="sm" onClick={refresh}>{C.refresh}</Button>}
    </div>
    {binding ? <>
      <strong className="break-all">{binding.repository}</strong>
      {!slug && <p>{C.unavailable}</p>}
      {slug && binding.syncFailed && <p role="status">{C.syncFailed}</p>}
      {timeline ? <>
      {binding.lastPushAt && <p>{C.latest} · <code>{binding.lastPushSha?.slice(0, 8)}</code> · {formatEvidenceTimestamp(binding.lastPushAt)}</p>}
      {binding.releases.length ? <>
        <p className="text-muted-foreground">{C.context}</p>
        <ol className="grid gap-2">{binding.releases.map(row => <li key={row.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-control bg-background px-3 py-2">
          <a className="font-mono font-medium underline" rel="noreferrer" target="_blank" href={`https://github.com/${binding.repository}/commit/${row.revision}`}>{row.revision.slice(0, 8)}</a>
          <time dateTime={row.reportedAt}>{formatEvidenceTimestamp(row.reportedAt)}</time>
          <span>{checkStatus(row)}</span>
          {row.serving && <span>{C[row.serving]}</span>}
        </li>)}</ol>
        {slug && (after?.run === 'COMPLETED' && before?.run === 'COMPLETED'
          ? <ReleaseComparison query={query} repository={binding.repository} before={before} after={after} refresh={refresh} />
          : <p className="text-muted-foreground">{C.pendingPair}</p>)}
      </> : <p>{C.empty}</p>}
      </> : slug ? <Link className="inline-flex min-h-11 items-center font-medium underline" href={`/sites/${siteId}?view=timeline`}>{C.history}</Link> : null}
      {!timeline && (disconnectState === 'changed' ? <Button variant="outline" onClick={refresh}>{C.refresh}</Button> : disconnectState === 'confirm' ? <div className="grid gap-2">
        <p>{C.warning}</p>
        <Button className="h-auto min-h-11 whitespace-normal" variant="destructive" disabled={busy} onClick={() => void act('disconnect')}>{C.confirm}</Button>
        <Button ref={cancel} variant="ghost" disabled={busy} onClick={() => { returnFocus.current = true; setDisconnectState('ready') }}>{C.cancel}</Button>
      </div> : <div><Button ref={disconnect} variant="ghost" disabled={busy} onClick={() => setDisconnectState('confirm')}>{C.disconnect}</Button></div>)}
    </> : <form className="grid gap-3" onSubmit={event => {
      event.preventDefault()
      void act('connect', String(new FormData(event.currentTarget).get('repository')).trim())
    }}>
      <p>{C.permission}</p><p>{C.instructions}</p>
      <a className="underline" href={`https://github.com/apps/${slug}/installations/new`} target="_blank" rel="noreferrer">{C.install}</a>
      <label>{C.repository}<Input name="repository" required placeholder={C.example} maxLength={160} /></label>
      <p className="text-muted-foreground">{C.privacy}</p>
      <div><Button type="submit" disabled={busy}>{C.connect}</Button></div>
    </form>}
    {feedback && <p role="status">{feedback}</p>}
  </section>
}
