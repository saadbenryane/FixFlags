/** Show enough of an invited address to recognize it without publishing it to whoever holds the link. */
export function maskInvitationEmail(email: string): string {
  const [local, domain] = email.split('@')
  if (!local || !domain) return '•••'
  return `${local.slice(0, 1)}•••@${domain}`
}
