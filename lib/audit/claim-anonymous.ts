import { hasPaidModelAccess } from '@/lib/billing/model-access'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import {
  clearAnonymousAuditCookie,
  incrementUsageOnCompleteForAudit,
  readClaimedAnonymousIds,
} from '@/lib/audit/usage'
import { remainingAiReportCredits } from '@/lib/audit/ai-report-entitlement'
import { enqueueAiReview } from '@/lib/audit/enqueue-ai-review'
import { hasUnlimitedScans } from '@/lib/auth/permissions'
import {
  canonicalProductHost,
  mergeContractIntoProductIntelligence,
  parseProductIntelligence,
  productNameFromUrl,
} from '@/lib/audit/product-intelligence'
import { parseProductContract } from '@/lib/audit/product-contract'
import { assertCanCreateProduct, loadSiteCapacity } from '@/lib/billing/product-capacity'
import { claimProvisionalSitesForProject, migrateProvisionalSiteDataToProject } from '@/lib/sites/ensure-site'
import { recordSiteLifecycleEvent } from '@/lib/analytics/site-events'
import { claimTransaction } from './preview-archive/claim'
import { archiveSelect } from './preview-archive/storage'
import { ensureDefaultMonitoring } from '@/lib/sites/application/default-monitoring'
import { initialSiteCheckAddress } from '@/lib/sites/check-address'
import { ensureOwnedFlagIdentities, ownedFlagIdentityInclude } from '@/lib/improvements/owned-flag-identity'
import { isCustomerFlag } from '@/lib/audit/attention'
import { publicPreviewCapture, publicPreviewRetrySpecWhere } from './public-preview-scope'

/** A read-only summary of unowned reports proved by this browser's signed cookie. */
export async function peekAnonymousAudits(userId: string): Promise<{ hostnames: string[]; hasFreeSlot: boolean }> {
  const ids = await readClaimedAnonymousIds()
  if (ids.length === 0) return { hostnames: [], hasFreeSlot: false }
  const [audits, capacity] = await Promise.all([
    prisma.audit.findMany({ where: { id: { in: ids }, userId: null }, select: { url: true } }),
    loadSiteCapacity(userId),
  ])
  return {
    hostnames: [...new Set(audits.map(audit => canonicalProductHost(audit.url)).filter((host): host is string => Boolean(host)))],
    hasFreeSlot: !capacity.atLimit,
  }
}

async function unlockClaimedAudit(audit: {
  id: string
  status: string
  aiReviewAt: Date | null
  triageAt: Date | null
}): Promise<void> {
  if (audit.aiReviewAt) return

  if (audit.status === 'COMPLETED' && audit.triageAt) {
    // Entitlement and durable task admission commit before best-effort delivery.
    await enqueueAiReview(audit.id)
    return
  }

  // Preserve entitlement for in-flight and partial reports. Prescription can
  // only consume a successful triage, which finalization re-reads before enqueue.
  await prisma.audit.update({ where: { id: audit.id }, data: { includeAi: true } })

  // Close the race where this audit completed between the transaction above
  // and the includeAi update. Queue job IDs are stable, so this remains
  // idempotent with the finalizer.
  const latest = await prisma.audit.findUnique({
    where: { id: audit.id },
    select: { status: true, aiReviewAt: true, triageAt: true },
  })
  if (latest?.status === 'COMPLETED' && latest.triageAt && !latest.aiReviewAt) {
    await enqueueAiReview(audit.id)
  }
}

export class ClaimSelectionChanged extends Error {}

export async function claimAnonymousAudits(userId: string, options?: { requireFreeSlot?: boolean; hostname?: string }): Promise<number> {
  const ids = await readClaimedAnonymousIds()
  if (!ids.length && options?.hostname) throw new ClaimSelectionChanged()
  if (ids.length === 0) return 0

  const { audits, claimedProjects } = await claimTransaction(
    async (tx, restore) => {
      const claimableAuthor = { OR: [{ userId: null }, { userId }] }
      const previewRetry = { ...publicPreviewCapture, executionSpec: publicPreviewRetrySpecWhere }
      const candidates = await tx.audit.findMany({
        where: {
          ...claimableAuthor,
          AND: [{ OR: [
            { id: { in: ids } },
            // Either signed attempt can recover the pair after a lost response.
            { ...previewRetry, parentId: { in: ids }, parent: { is: { ...publicPreviewCapture, ...claimableAuthor, parentId: null } } },
            { ...publicPreviewCapture, parentId: null,
              monitoringAudits: { some: { ...previewRetry, ...claimableAuthor, id: { in: ids } } } },
          ] }],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          userId: true,
          status: true,
          aiReviewAt: true,
          triageAt: true,
          skipUsageCount: true,
          usageCountedAt: true,
          url: true,
          projectId: true,
          productContract: true,
          previewArchive: { select: archiveSelect },
        },
      })

      // Scope restoration and all downstream effects to the confirmed website.
      // Legacy single-site clients may omit the host, never choose for them.
      if (options?.requireFreeSlot && !options.hostname && new Set(candidates.map(a => canonicalProductHost(a.url))).size > 1)
        throw new ClaimSelectionChanged()
      const claimable = options?.hostname
        ? candidates.filter(a => canonicalProductHost(a.url) === options.hostname)
        : candidates
      if (options?.hostname && !claimable.length) throw new ClaimSelectionChanged()
      // A replay after a lost response may already own the last available slot.
      if (options?.requireFreeSlot && claimable.some(a => !a.userId || !a.projectId))
        await assertCanCreateProduct(tx, userId)
      await restore(claimable)
      const projects = new Map<string, { id: string; canonicalHost: string; auditIds: string[]; importedContext: boolean }>()
      for (const audit of claimable) {
        const canonicalHost = canonicalProductHost(audit.url)
        if (!canonicalHost) throw new Error(`Cannot attach Product for audit ${audit.id}`)
        let project = audit.projectId
          ? await tx.project.findUnique({
              where: { id: audit.projectId },
              select: { id: true, userId: true, productIntelligence: true, deletedAt: true },
            })
          : await tx.project.findUnique({
              where: { userId_canonicalHost: { userId, canonicalHost } },
              select: { id: true, userId: true, productIntelligence: true, deletedAt: true },
            })
        // A report claim proves possession of this report, not authority over
        // a linked Site whose ownership may have changed since the first claim.
        if (audit.projectId && project?.userId !== userId) {
          throw new Error('Site is no longer owned by this account')
        }
        if (project?.deletedAt) {
          await assertCanCreateProduct(tx, userId)
          await tx.project.update({ where: { id: project.id }, data: { deletedAt: null } })
        }
        if (!project) {
          await assertCanCreateProduct(tx, userId)
          project = await tx.project.upsert({
              where: { userId_canonicalHost: { userId, canonicalHost } },
              create: {
                userId,
                name: productNameFromUrl(audit.url),
                url: initialSiteCheckAddress(audit.url),
                canonicalHost,
                isManaged: false,
              },
              update: { deletedAt: null },
              select: { id: true, userId: true, productIntelligence: true, deletedAt: true },
            })
        }
        if (!project) throw new Error(`Cannot attach Product for audit ${audit.id}`)

        const claimed = projects.get(project.id) ?? { id: project.id, canonicalHost, auditIds: [], importedContext: false }
        if (audit.userId !== userId || audit.projectId !== project.id) {
          // A fresh attachment may seed context once from the newest usable
          // report. Owner edits and already-attached reports keep their authority.
          const current = parseProductIntelligence(project.productIntelligence)
          const contract = !claimed.importedContext && current?.source !== 'user' ? parseProductContract(audit.productContract) : null
          if (contract) {
            const next = mergeContractIntoProductIntelligence(current, contract)
            await tx.project.update({ where: { id: project.id }, data: {
              productIntelligence: next as unknown as Prisma.InputJsonObject,
              productIntelligenceRevision: { increment: 1 },
            } })
            claimed.importedContext = true
          }
          await tx.audit.update({ where: { id: audit.id }, data: { userId, projectId: project.id, anonymousClaimExpiresAt: null, previewArchiveAfter: null } })
        }
        claimed.auditIds.push(audit.id)
        projects.set(project.id, claimed)
      }
      for (const project of projects.values()) {
        const input = { userId, projectId: project.id, canonicalHost: project.canonicalHost, primaryAuditIds: project.auditIds }
        await claimProvisionalSitesForProject(input, tx)
        await migrateProvisionalSiteDataToProject(input, tx)
        // Identity, bindings and defaults become visible together. An interrupted
        // migration rolls back the claim rather than publishing an empty Site.
        await ensureDefaultMonitoring(tx, project.id, userId)
        // Owned results publish durable incident links with the claim. Exact
        // source links remain historical resources after repair and recurrence.
        const unlinked = await tx.flag.findMany({ where: { auditId: { in: project.auditIds },
          improvementOccurrence: null, status: { in: ['OPEN', 'REGRESSED'] } }, include: ownedFlagIdentityInclude })
        await ensureOwnedFlagIdentities(tx, unlinked.filter(isCustomerFlag), { userId, transport: 'SYSTEM' })
      }
      return { audits: claimable, claimedProjects: [...projects.values()] }
    }
  )

  const newlyClaimedIds = new Set(audits.filter((audit) => audit.userId === null).map((audit) => audit.id))
  for (const project of claimedProjects) {
    for (const auditId of project.auditIds) {
      // A retry of an older claim cannot establish its original transition time.
      if (!newlyClaimedIds.has(auditId)) continue
      await recordSiteLifecycleEvent({
        name: 'analysis_claimed',
        idempotencyKey: `analysis_claimed:${auditId}`,
        userId,
        projectId: project.id,
      }).catch(() => undefined)
    }
    await recordSiteLifecycleEvent({
      name: 'site_claimed',
      idempotencyKey: `site_claimed:${userId}:${project.id}`,
      userId,
      projectId: project.id,
      properties: { auditCount: project.auditIds.length },
    }).catch(() => undefined)
  }

  if (audits.length === 0) {
    await clearAnonymousAuditCookie()
    return 0
  }


  // Claimed teasers count once toward the active monthly quota (idempotent via usageCountedAt).
  for (const audit of audits) {
    if (audit.skipUsageCount || audit.usageCountedAt) continue
    if (audit.status === 'COMPLETED') {
      await incrementUsageOnCompleteForAudit(audit.id, userId)
    }
    // In-flight audits: finalize will count when COMPLETED with userId set.
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, auditsUsed: true, auditsLimit: true, plan: true, subscriptionStatus: true },
  })

  if (user && hasPaidModelAccess(user)) {
    let credits = hasUnlimitedScans(user) ? Infinity : await remainingAiReportCredits(user)
    for (const audit of audits) {
      if (credits <= 0) break
      if (audit.aiReviewAt) continue
      await unlockClaimedAudit(audit)
      credits -= 1
    }
  }

  // Delete only after every critical stage succeeds. Ownership, usage and
  // durable task admission are idempotent when an interrupted claim retries.
  await clearAnonymousAuditCookie(options?.hostname ? new Set(audits.map(a => a.id)) : undefined)
  return audits.length
}
