import type { Metadata, Route } from 'next'
import Link from 'next/link'
import { headers } from 'next/headers'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { Button } from '@/components/ui/button'
import { Heading, Muted } from '@/components/ui/typography'
import { TEAM_JOIN, TEAM_ROLE_LABELS } from '@/lib/marketing/copy/teams'
import { loadInvitationByToken } from '@/lib/teams/service'
import { maskInvitationEmail } from '@/lib/teams/mask'
import { TeamJoinActions } from '@/components/teams/TeamJoinActions'

export const metadata: Metadata = { title: TEAM_JOIN.metaTitle, robots: { index: false, follow: false } }

function JoinFrame({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="w-full max-w-md space-y-6 text-center" aria-labelledby="team-join-title">
    <Heading as="h1" id="team-join-title" className="text-balance">{title}</Heading>
    {children}
  </section>
}

/**
 * Team invitation landing. Works signed out: the link identifies the
 * invitation, and accepting requires an account with the invited, verified
 * address. Malformed, expired, cancelled and used links look the same.
 */
export default async function TeamJoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const [invitation, session] = await Promise.all([
    loadInvitationByToken(token),
    auth.api.getSession({ headers: await headers() }).catch(() => null),
  ])
  const here = `/join/${encodeURIComponent(token)}`

  if (invitation.state === 'unavailable') {
    return <JoinFrame title={TEAM_JOIN.unavailableTitle}><Muted className="text-pretty">{TEAM_JOIN.unavailableBody}</Muted></JoinFrame>
  }

  const viewer = session?.user?.id ? await prisma.user.findUnique({ where: { id: session.user.id },
    select: { id: true, email: true, emailVerified: true,
      teamMemberships: { where: { teamId: invitation.teamId }, select: { id: true } } } }) : null

  if (viewer?.teamMemberships.length) {
    return <JoinFrame title={TEAM_JOIN.alreadyMemberTitle}>
      <Muted className="text-pretty">{TEAM_JOIN.joinedBody(invitation.teamName)}</Muted>
      <Button asChild><Link href="/dashboard">{TEAM_JOIN.openWebsites}</Link></Button>
    </JoinFrame>
  }
  if (invitation.state === 'accepted') {
    return <JoinFrame title={TEAM_JOIN.unavailableTitle}><Muted className="text-pretty">{TEAM_JOIN.unavailableBody}</Muted></JoinFrame>
  }

  const role = TEAM_ROLE_LABELS[invitation.role]
  const intro = <div className="space-y-2">
    <p className="text-pretty">{invitation.inviterName ? TEAM_JOIN.invitedBy(invitation.inviterName, role) : TEAM_JOIN.invitedNoInviter(role)}</p>
    <Muted className="text-pretty">{TEAM_JOIN.whatYouGet}</Muted>
  </div>
  const title = TEAM_JOIN.heading(invitation.teamName)

  if (!viewer) {
    return <JoinFrame title={title}>
      {intro}
      <Muted className="text-pretty">{TEAM_JOIN.sentTo(maskInvitationEmail(invitation.email))} {TEAM_JOIN.signedOutHint}</Muted>
      <div className="flex flex-col gap-3">
        <Button asChild><Link href={`/sign-up?next=${encodeURIComponent(here)}` as Route}>{TEAM_JOIN.createAccount}</Link></Button>
        <Button asChild variant="outline"><Link href={`/sign-in?next=${encodeURIComponent(here)}` as Route}>{TEAM_JOIN.signIn}</Link></Button>
        <TeamJoinActions token={token} canAccept={false} />
      </div>
    </JoinFrame>
  }

  const matches = viewer.email.trim().toLowerCase() === invitation.email
  if (!matches) {
    return <JoinFrame title={title}>
      {intro}
      <Muted className="text-pretty">{TEAM_JOIN.wrongAccount(maskInvitationEmail(invitation.email))}</Muted>
      <div className="flex flex-col gap-3">
        <Button asChild variant="outline"><Link href={`/sign-in?next=${encodeURIComponent(here)}` as Route}>{TEAM_JOIN.switchAccount}</Link></Button>
        <TeamJoinActions token={token} canAccept={false} />
      </div>
    </JoinFrame>
  }
  if (!viewer.emailVerified) {
    return <JoinFrame title={title}>{intro}<Muted className="text-pretty">{TEAM_JOIN.verifyEmail}</Muted></JoinFrame>
  }
  return <JoinFrame title={title}>
    {intro}
    <TeamJoinActions token={token} canAccept teamName={invitation.teamName} />
  </JoinFrame>
}
