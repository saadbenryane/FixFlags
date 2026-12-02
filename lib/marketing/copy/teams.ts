/**
 * Team settings, invitation email and join page copy. Teams share the owner's
 * Sites with invited people. Do not use this copy on public marketing pages
 * until the feature is released and tested in production.
 */
export const TEAM_ROLE_LABELS = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  MEMBER: 'Member',
} as const

export const TEAM_ROLE_DESCRIPTIONS = {
  ADMIN: 'Works on every Site and manages people on the team.',
  MEMBER: 'Sees every Site, starts checks and asks FixFlags to verify fixes.',
} as const

export const TEAM_SETTINGS = {
  title: 'Team',
  description: 'Invite people to work on your Sites with you. You keep ownership, billing and Site settings.',
  defaultName: (ownerName: string) => `${ownerName}’s team`,
  nameLabel: 'Team name',
  nameSave: 'Save name',
  nameSaved: 'Saved',
  people: 'People',
  you: 'You',
  pending: 'Invited',
  expired: 'Invitation expired',
  invitedOn: (date: string) => `Invited ${date}`,
  emailNotSent: 'Email not sent. Share the invitation link instead.',
  inviteTitle: 'Invite someone',
  emailLabel: 'Email',
  emailPlaceholder: 'name@company.com',
  roleLabel: 'Role',
  inviteSubmit: 'Send invitation',
  inviteSent: (email: string) => `Invitation sent to ${email}.`,
  inviteCreatedNoEmail: (email: string) => `Invitation created for ${email}. Email delivery is unavailable, so share this link with them.`,
  inviteLinkLabel: 'Invitation link',
  inviteLinkHint: 'Only the person who signs in with this email address can accept it. The link expires in 7 days.',
  copyLink: 'Copy link',
  copied: 'Copied',
  resend: 'Send again',
  revoke: 'Cancel invitation',
  remove: 'Remove',
  removeConfirm: (name: string) => `Remove ${name} from the team? They lose access to every Site on it right away.`,
  makeAdmin: 'Make admin',
  makeMember: 'Make member',
  memberOf: 'Teams you belong to',
  memberOfDescription: 'You can open these Sites from Websites.',
  ownedBy: (ownerName: string) => `Owned by ${ownerName}`,
  leave: 'Leave team',
  leaveConfirm: (teamName: string) => `Leave ${teamName}? You lose access to its Sites until someone invites you again.`,
  empty: 'No one else is on your team yet.',
  loadFailed: 'Team details could not load. Refresh to try again.',
} as const

export const TEAM_ERRORS = {
  signIn: 'Sign in to manage your team.',
  notFound: 'This team or person is no longer available.',
  forbidden: 'Only the team owner or an admin can do this.',
  invalidEmail: 'Enter a valid email address.',
  invalidName: 'Enter a team name up to 80 characters.',
  invalidRole: 'Choose Admin or Member.',
  selfInvite: 'You already own this team.',
  alreadyMember: 'This person is already on the team.',
  seatLimit: (limit: number) => `A team can have up to ${limit} people, including invitations.`,
  rateLimited: 'Too many invitations in a short time. Try again in a few minutes.',
  accountUnavailable: 'This account cannot change team access.',
  ownerCannotLeave: 'The owner cannot leave their own team.',
  generic: 'Team access could not be changed. Try again.',
} as const

export const TEAM_INVITE_EMAIL = {
  subject: (inviterName: string, teamName: string) => `${inviterName} invited you to ${teamName} on FixFlags`,
  heading: (teamName: string) => `Join ${teamName} on FixFlags`,
  body: (inviterName: string, teamName: string, role: string) =>
    `${inviterName} invited you to ${teamName} as ${role === 'Admin' ? 'an' : 'a'} ${role}. You will see the team’s Sites, their Flags and the fixes FixFlags verifies.`,
  cta: 'Open invitation',
  expiry: 'This invitation expires in 7 days. If you were not expecting it, you can ignore this email.',
} as const

export const TEAM_JOIN = {
  metaTitle: 'Team invitation',
  heading: (teamName: string) => `Join ${teamName}`,
  invitedBy: (inviterName: string, role: string) => `${inviterName} invited you as ${role === 'Admin' ? 'an' : 'a'} ${role}.`,
  invitedNoInviter: (role: string) => `You were invited as ${role === 'Admin' ? 'an' : 'a'} ${role}.`,
  sentTo: (email: string) => `This invitation was sent to ${email}.`,
  whatYouGet: 'You will see the team’s Sites, their Flags and the fixes FixFlags verifies. The owner keeps billing and Site settings.',
  accept: 'Join team',
  decline: 'Decline',
  createAccount: 'Create an account to join',
  signIn: 'I already have an account',
  signedOutHint: 'Use the email address this invitation was sent to.',
  wrongAccount: (masked: string) => `This invitation is for ${masked}. Sign in with that address to join.`,
  switchAccount: 'Sign in with another account',
  verifyEmail: 'Verify your email address first, then open this invitation again.',
  joinedTitle: 'You’re on the team',
  joinedBody: (teamName: string) => `${teamName}’s Sites are now in your Websites list.`,
  openWebsites: 'Open Websites',
  declinedTitle: 'Invitation declined',
  declinedBody: 'Nothing changed on your account. The person who invited you can send a new invitation.',
  unavailableTitle: 'This invitation is no longer available',
  unavailableBody: 'It may have expired, been cancelled or already been used. Ask the person who invited you to send a new one.',
  alreadyMemberTitle: 'You’re already on this team',
  failed: 'The invitation could not be accepted. Try again.',
} as const
