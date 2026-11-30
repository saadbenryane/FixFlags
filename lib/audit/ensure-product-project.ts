import { executionTransaction } from '@/lib/audit/execution-ownership'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import {
  canonicalProductHost,
  parseProductIntelligence,
  productNameFromUrl,
  type ProductIntelligence,
} from '@/lib/audit/product-intelligence'
import { assertCanCreateProduct } from '@/lib/billing/product-capacity'
import { productTransaction } from '@/lib/billing/product-transaction'
import { ensureDefaultMonitoring } from '@/lib/sites/application/default-monitoring'
import { initialSiteCheckAddress } from '@/lib/sites/check-address'
import type { SiteJourneyFocus } from '@/lib/sites/settings-contract'

const MAX_PI_MUTATION_ATTEMPTS = 5
const projectContextSelect = { id: true, productIntelligence: true, journeyFocus: true } satisfies Prisma.ProjectSelect

/**
 * Resolve the one internal Product owned by this user and exact hostname.
 * Studio Projects promote this same row instead of creating a parallel record.
 */
export async function ensureProductProject(
  userId: string,
  auditUrl: string,
  transaction?: Prisma.TransactionClient,
  options: { startingCheckUrl?: string } = {},
): Promise<{ id: string; productIntelligence: ProductIntelligence | null; journeyFocus: SiteJourneyFocus | null }> {
  const canonicalHost = canonicalProductHost(auditUrl)
  if (!canonicalHost) throw new Error('A valid Product hostname is required')
  const checkAddress = initialSiteCheckAddress(auditUrl)

  const resolve = async (tx: Prisma.TransactionClient) => {
    const existing = await tx.project.findUnique({
      where: { userId_canonicalHost: { userId, canonicalHost } },
      select: { ...projectContextSelect, deletedAt: true },
    })
    if (existing) {
      if (!existing.deletedAt) {
        await ensureDefaultMonitoring(tx, existing.id, userId, undefined, options)
        return existing
      }
      await assertCanCreateProduct(tx, userId)
      const project = await tx.project.update({
        where: { id: existing.id },
        data: { deletedAt: null },
        select: projectContextSelect,
      })
      await ensureDefaultMonitoring(tx, project.id, userId, undefined, { restored: true })
      return project
    }

    await assertCanCreateProduct(tx, userId)
    const project = await tx.project.upsert({
      where: { userId_canonicalHost: { userId, canonicalHost } },
      create: {
        userId,
        name: productNameFromUrl(auditUrl),
        url: checkAddress,
        canonicalHost,
        isManaged: false,
      },
      update: { deletedAt: null },
      select: projectContextSelect,
    })
    await ensureDefaultMonitoring(tx, project.id, userId, undefined, options)
    return project
  }
  const project = transaction
    ? await resolve(transaction)
    : await productTransaction(resolve)

  return {
    id: project.id,
    productIntelligence: parseProductIntelligence(project.productIntelligence),
    journeyFocus: project.journeyFocus,
  }
}

export async function loadProjectIntelligence(
  projectId: string
): Promise<ProductIntelligence | null> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { productIntelligence: true },
  })
  return parseProductIntelligence(project?.productIntelligence)
}

/**
 * The only Product Intelligence write path. Serializable read + compare-and-swap
 * prevents Contract edits, feedback, claims, and re-check learning from erasing
 * one another. Mutations are retried against the newest revision. A supplied
 * transaction commits context with its owning action instead of a later write.
 */
export async function mutateProjectIntelligence(
  projectId: string,
  mutation: (current: ProductIntelligence | null) => ProductIntelligence,
  transaction?: Prisma.TransactionClient,
): Promise<ProductIntelligence> {
  for (let attempt = 0; attempt < MAX_PI_MUTATION_ATTEMPTS; attempt += 1) {
    const write = async (tx: Prisma.TransactionClient) => {
      const project = await tx.project.findUnique({
        where: { id: projectId },
        select: { productIntelligence: true, productIntelligenceRevision: true },
      })
      if (!project) throw new Error('Product not found')

      const next = mutation(parseProductIntelligence(project.productIntelligence))
      const updated = await tx.project.updateMany({
        where: {
          id: projectId,
          productIntelligenceRevision: project.productIntelligenceRevision,
        },
        data: {
          productIntelligence: next as unknown as Prisma.InputJsonObject,
          productIntelligenceRevision: { increment: 1 },
        },
      })
      return updated.count === 1 ? next : null
    }
    const outcome = transaction ? await write(transaction)
      : await executionTransaction(write, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    if (outcome) return outcome
  }

  throw new Error('Product Intelligence changed concurrently; retry the update')
}
