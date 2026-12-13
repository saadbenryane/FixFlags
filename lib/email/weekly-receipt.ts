import type { Prisma } from '@prisma/client'
import { monitoringAccountWhere } from '@/lib/billing/monitoring-query'
import { FROM_EMAIL } from './from'
import { weeklyMonitoringStartedEmail } from './monitoring-started'
import { notificationEmailSnapshotSchema } from './notification-delivery'
import { isReservedEmailRecipient } from './recipient'

export const WEEKLY_RECEIPT = 'weekly-start:'

/** One setup receipt per owner, website and target revision. Commit it with the schedule. */
export async function queueWeeklyReceipt(tx: Prisma.TransactionClient, userId: string, projectId: string) {
  const site = await tx.project.findFirst({
    where: { id: projectId, userId, deletedAt: null, watchInterval: 'WEEKLY', watchPausedAt: null,
      notificationLevel: { not: 'OFF' }, user: { emailVerified: true, ...monitoringAccountWhere(new Date()) } },
    select: { url: true, watchTargetRevision: true, user: { select: { email: true } } },
  })
  if (!site?.user || isReservedEmailRecipient(site.user.email)) return
  const emailType = WEEKLY_RECEIPT + site.watchTargetRevision + ':' + projectId
  const payload = notificationEmailSnapshotSchema.parse({
    version: 1, from: FROM_EMAIL, to: site.user.email,
    ...weeklyMonitoringStartedEmail({ projectId, url: site.url }),
    tags: [{ name: 'type', value: 'weekly-start' }],
  })
  await tx.emailLog.createMany({ data: [{ userId, emailType, payload, nextAttemptAt: new Date() }], skipDuplicates: true })
}

/** Use the target that produced the receipt, including on a provider retry. */
export function weeklyReceiptOwner(emailType: string, now: Date): Prisma.UserWhereInput | null {
  if (!emailType.startsWith(WEEKLY_RECEIPT)) return null
  const match = /^(\d+):(.+)$/.exec(emailType.slice(WEEKLY_RECEIPT.length))
  if (!match || Number(match[1]) > 2147483647) return null
  return { ...monitoringAccountWhere(now), projects: { some: {
    id: match[2], watchTargetRevision: Number(match[1]), deletedAt: null, watchInterval: 'WEEKLY',
    watchPausedAt: null, notificationLevel: { not: 'OFF' },
  } } }
}
