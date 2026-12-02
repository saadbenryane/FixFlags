'use client'

import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { TEAM_ERRORS, TEAM_ROLE_DESCRIPTIONS, TEAM_ROLE_LABELS, TEAM_SETTINGS as C } from '@/lib/marketing/copy/teams'
import type { TeamPanel, TeamSettings as TeamSettingsData } from '@/lib/teams/service'

type Role = 'ADMIN' | 'MEMBER'
type Notice = { kind: 'status' | 'error'; text: string; link?: string }

async function teamRequest<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) } })
  const body = await response.json().catch(() => null) as (T & { message?: string }) | null
  if (!response.ok || !body) throw new Error(body?.message || TEAM_ERRORS.generic)
  return body
}

const dateFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' })

function RoleSelect({ id, value, onChange, disabled }: { id?: string; value: Role; onChange: (role: Role) => void; disabled?: boolean }) {
  return <Select value={value} onValueChange={next => onChange(next as Role)} disabled={disabled}>
    <SelectTrigger id={id} className="h-11 w-full sm:w-40"><SelectValue /></SelectTrigger>
    <SelectContent>
      {(['MEMBER', 'ADMIN'] as const).map(role => <SelectItem key={role} value={role}>{TEAM_ROLE_LABELS[role]}</SelectItem>)}
    </SelectContent>
  </Select>
}

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false)
  return <div className="space-y-2">
    <div className="flex flex-col gap-2 sm:flex-row">
      <Input readOnly value={link} aria-label={C.inviteLinkLabel} onFocus={event => event.currentTarget.select()} className="font-mono text-sm" />
      <Button type="button" variant="outline" onClick={() => {
        void navigator.clipboard?.writeText(link).then(() => setCopied(true)).catch(() => undefined)
      }}>{copied ? C.copied : C.copyLink}</Button>
    </div>
    <p className="text-sm text-muted-foreground">{C.inviteLinkHint}</p>
  </div>
}

function ManagedTeam({ panel, viewerId, onChange }: { panel: TeamPanel; viewerId: string; onChange: () => Promise<void> }) {
  const { confirm, confirmDialog } = useConfirm()
  const [name, setName] = useState(panel.name)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('MEMBER')
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const own = panel.viewerRole === 'OWNER'

  async function act(key: string, work: () => Promise<Notice | null | void>) {
    setBusy(key); setNotice(null)
    try {
      const next = await work()
      if (next) setNotice(next)
      await onChange()
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : TEAM_ERRORS.generic })
    } finally { setBusy(null) }
  }

  async function invite(target: string, inviteRole: Role, key: string) {
    const result = await teamRequest<{ emailSent: boolean; link: string; invitation: { email: string } }>('/api/team/invitations', {
      method: 'POST', body: JSON.stringify({ teamId: panel.teamId ?? undefined, email: target, role: inviteRole }) })
    if (key === 'invite') setEmail('')
    return result.emailSent
      ? { kind: 'status' as const, text: C.inviteSent(result.invitation.email), link: result.link }
      : { kind: 'status' as const, text: C.inviteCreatedNoEmail(result.invitation.email), link: result.link }
  }

  function submitInvite(event: FormEvent) {
    event.preventDefault()
    void act('invite', () => invite(email, role, 'invite'))
  }

  function saveName(event: FormEvent) {
    event.preventDefault()
    void act('name', async () => {
      await teamRequest('/api/team', { method: 'PATCH', body: JSON.stringify({ teamId: panel.teamId ?? undefined, name }) })
      return { kind: 'status', text: C.nameSaved }
    })
  }

  const people = [
    { key: panel.owner.userId, name: panel.owner.name, email: panel.owner.email, role: 'OWNER' as const, membershipId: null },
    ...panel.members.map(member => ({ key: member.userId, name: member.name, email: member.email, role: member.role, membershipId: member.membershipId })),
  ]

  return <Card variant="subtle">
    {confirmDialog}
    <CardHeader>
      <CardTitle as="h2" className="text-base">{own ? C.title : panel.name}</CardTitle>
      <CardDescription>{own ? C.description : C.ownedBy(panel.owner.name)}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-8">
      <form onSubmit={saveName} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Field label={C.nameLabel} className="flex-1">
          {field => <Input {...field} value={name} maxLength={80} onChange={event => setName(event.target.value)} />}
        </Field>
        <Button type="submit" variant="outline" disabled={busy !== null || !name.trim() || name.trim() === panel.name}>{C.nameSave}</Button>
      </form>

      <section aria-labelledby={`team-people-${panel.teamId ?? 'own'}`} className="space-y-3">
        <h3 id={`team-people-${panel.teamId ?? 'own'}`} className="text-sm font-medium">{C.people}</h3>
        <ul className="space-y-2">
          {people.map(person => <li key={person.key} className="flex flex-col gap-2 rounded-[var(--radius-control)] bg-muted/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="truncate font-medium">{person.name}{person.key === viewerId ? <span className="text-muted-foreground"> ({C.you})</span> : null}</p>
              <p className="truncate text-sm text-muted-foreground">{person.email} · {TEAM_ROLE_LABELS[person.role]}</p>
            </div>
            {person.membershipId && person.key !== viewerId ? <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void act(`role:${person.membershipId}`, async () => {
                await teamRequest(`/api/team/members/${person.membershipId}`, { method: 'PATCH',
                  body: JSON.stringify({ role: person.role === 'ADMIN' ? 'MEMBER' : 'ADMIN' }) })
              })}>{person.role === 'ADMIN' ? C.makeMember : C.makeAdmin}</Button>
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void act(`remove:${person.membershipId}`, async () => {
                if (!await confirm({ title: C.remove, description: C.removeConfirm(person.name), confirmLabel: C.remove, destructive: true })) return
                await teamRequest(`/api/team/members/${person.membershipId}`, { method: 'DELETE' })
              })}>{C.remove}</Button>
            </div> : null}
          </li>)}
          {panel.invitations.map(invitation => <li key={invitation.invitationId} className="flex flex-col gap-2 rounded-[var(--radius-control)] bg-muted/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="truncate font-medium">{invitation.email}</p>
              <p className="text-sm text-muted-foreground">
                {invitation.expired ? C.expired : `${C.pending} · ${TEAM_ROLE_LABELS[invitation.role]} · ${C.invitedOn(dateFormat.format(new Date(invitation.invitedAt)))}`}
                {!invitation.expired && !invitation.emailSent ? <span className="block">{C.emailNotSent}</span> : null}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void act(`resend:${invitation.invitationId}`, () => invite(invitation.email, invitation.role, 'resend'))}>{C.resend}</Button>
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void act(`revoke:${invitation.invitationId}`, async () => {
                await teamRequest(`/api/team/invitations/${invitation.invitationId}`, { method: 'DELETE' })
              })}>{C.revoke}</Button>
            </div>
          </li>)}
        </ul>
        {panel.members.length === 0 && panel.invitations.length === 0 ? <p className="text-sm text-muted-foreground">{C.empty}</p> : null}
      </section>

      <form onSubmit={submitInvite} className="space-y-4" aria-labelledby={`team-invite-${panel.teamId ?? 'own'}`}>
        <h3 id={`team-invite-${panel.teamId ?? 'own'}`} className="text-sm font-medium">{C.inviteTitle}</h3>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Field label={C.emailLabel} className="flex-1">
            {field => <Input {...field} type="email" required autoComplete="off" placeholder={C.emailPlaceholder} value={email} onChange={event => setEmail(event.target.value)} />}
          </Field>
          <Field label={C.roleLabel}>
            {field => <RoleSelect id={field.id} value={role} onChange={setRole} disabled={busy !== null} />}
          </Field>
          <Button type="submit" disabled={busy !== null || !email.trim()}>{C.inviteSubmit}</Button>
        </div>
        <p className="text-sm text-muted-foreground">{TEAM_ROLE_DESCRIPTIONS[role]}</p>
      </form>

      {notice ? <div role={notice.kind === 'error' ? 'alert' : 'status'} className="space-y-3">
        <p className={notice.kind === 'error' ? 'text-sm text-destructive' : 'text-sm'}>{notice.text}</p>
        {notice.link ? <CopyLink link={notice.link} /> : null}
      </div> : null}

      {!own && panel.viewerMembershipId ? <Button variant="outline" disabled={busy !== null} onClick={() => void act('leave', async () => {
        if (!await confirm({ title: C.leave, description: C.leaveConfirm(panel.name), confirmLabel: C.leave, destructive: true })) return
        await teamRequest(`/api/team/members/${panel.viewerMembershipId}`, { method: 'DELETE' })
      })}>{C.leave}</Button> : null}
    </CardContent>
  </Card>
}

function MemberTeams({ teams, onChange }: { teams: TeamSettingsData['memberOf']; onChange: () => Promise<void> }) {
  const { confirm, confirmDialog } = useConfirm()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!teams.length) return null
  return <Card variant="subtle">
    {confirmDialog}
    <CardHeader>
      <CardTitle as="h2" className="text-base">{C.memberOf}</CardTitle>
      <CardDescription>{C.memberOfDescription}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-2">
      <ul className="space-y-2">
        {teams.map(team => <li key={team.membershipId} className="flex flex-col gap-2 rounded-[var(--radius-control)] bg-muted/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="truncate font-medium">{team.name}</p>
            <p className="truncate text-sm text-muted-foreground">{C.ownedBy(team.ownerName)} · {TEAM_ROLE_LABELS[team.role]}</p>
          </div>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void (async () => {
            if (!await confirm({ title: C.leave, description: C.leaveConfirm(team.name), confirmLabel: C.leave, destructive: true })) return
            setBusy(true); setError(null)
            try {
              await teamRequest(`/api/team/members/${team.membershipId}`, { method: 'DELETE' })
              await onChange()
            } catch (failure) { setError(failure instanceof Error ? failure.message : TEAM_ERRORS.generic) } finally { setBusy(false) }
          })()}>{C.leave}</Button>
        </li>)}
      </ul>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </CardContent>
  </Card>
}

/** Team management in account settings. Server routes authorize every change. */
export function TeamSettings({ viewerId, initial }: { viewerId: string; initial: TeamSettingsData }) {
  const [settings, setSettings] = useState(initial)
  const [loadError, setLoadError] = useState(false)
  async function refresh() {
    try {
      setSettings(await teamRequest<TeamSettingsData>('/api/team', { method: 'GET' }))
      setLoadError(false)
    } catch { setLoadError(true) }
  }
  return <>
    {settings.managed.map(panel => <ManagedTeam key={panel.viewerRole === 'OWNER' ? 'own' : panel.teamId} panel={panel} viewerId={viewerId} onChange={refresh} />)}
    <MemberTeams teams={settings.memberOf} onChange={refresh} />
    {loadError ? <p role="alert" className="text-sm text-destructive">{C.loadFailed}</p> : null}
  </>
}
