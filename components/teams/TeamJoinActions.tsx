'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Heading, Muted } from '@/components/ui/typography'
import { TEAM_JOIN } from '@/lib/marketing/copy/teams'

type JoinState = 'idle' | 'busy' | 'joined' | 'declined'

async function respond(token: string, action: 'accept' | 'decline') {
  const response = await fetch('/api/team/join', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
    body: JSON.stringify({ token, action }),
  })
  const body = await response.json().catch(() => null) as { message?: string; teamName?: string } | null
  if (!response.ok) throw new Error(body?.message || TEAM_JOIN.failed)
  return body
}

export function TeamJoinActions({ token, canAccept, teamName }: { token: string; canAccept: boolean; teamName?: string }) {
  const [state, setState] = useState<JoinState>('idle')
  const [error, setError] = useState<string | null>(null)

  async function run(action: 'accept' | 'decline') {
    setState('busy'); setError(null)
    try {
      await respond(token, action)
      setState(action === 'accept' ? 'joined' : 'declined')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : TEAM_JOIN.failed)
      setState('idle')
    }
  }

  if (state === 'joined') return <div className="space-y-4" role="status">
    <Heading as="h2" className="text-lg">{TEAM_JOIN.joinedTitle}</Heading>
    <Muted>{TEAM_JOIN.joinedBody(teamName ?? '')}</Muted>
    <Button asChild><Link href="/dashboard">{TEAM_JOIN.openWebsites}</Link></Button>
  </div>
  if (state === 'declined') return <div className="space-y-2" role="status">
    <Heading as="h2" className="text-lg">{TEAM_JOIN.declinedTitle}</Heading>
    <Muted>{TEAM_JOIN.declinedBody}</Muted>
  </div>

  const busy = state === 'busy'
  return <div className="flex flex-col gap-3">
    {canAccept ? <Button onClick={() => void run('accept')} disabled={busy}>{TEAM_JOIN.accept}</Button> : null}
    <Button variant="ghost" onClick={() => void run('decline')} disabled={busy}>{TEAM_JOIN.decline}</Button>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </div>
}
