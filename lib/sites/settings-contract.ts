import { z } from 'zod'
import { parseSiteCheckAddress } from './check-address'

export const siteJourneyFocusSchema = z.enum(['CONTACT', 'SIGNUP', 'PRICING'])
export type SiteJourneyFocus = z.infer<typeof siteJourneyFocusSchema>
export const observedJourneyFocusSchema = z.object({
  focus: siteJourneyFocusSchema,
  observedAt: z.string().datetime(),
}).strict()
export type ObservedJourneyFocus = z.infer<typeof observedJourneyFocusSchema>
export const siteNameSchema = z.string().trim().min(1).max(120)
  .refine(value => !/[\p{Cc}\p{Bidi_Control}]/u.test(value))
export const observedSiteNameSchema = z.object({
  name: siteNameSchema,
  observedAt: z.string().datetime(),
}).strict()
export type ObservedSiteName = z.infer<typeof observedSiteNameSchema>

export const siteCheckAddressSchema = z.string().trim().min(1).max(2048).transform((value, context) => {
  const address = parseSiteCheckAddress(value)
  if (address) return address
  context.addIssue({ code: 'custom', message: 'Invalid public page address' })
  return z.NEVER
})

const operationalSettings = z.object({
  notificationLevel: z.enum(['FLAGS', 'CRITICAL_ONLY', 'OFF']).optional(),
  notifyOnRecovery: z.boolean().optional(),
  accountChecksEnabled: z.boolean().optional(),
}).strict()

function hasChanges(changes: Record<string, unknown>): boolean {
  return Object.entries(changes).some(([key, value]) => key !== 'ok' && value !== undefined)
}

export const siteSettingsWriteSchema = operationalSettings.refine(hasChanges)

const ownerSettings = operationalSettings.extend({
  journeyFocus: siteJourneyFocusSchema.nullable().optional(),
  siteName: siteNameSchema.optional(),
  checkAddress: siteCheckAddressSchema.optional(),
})

export const siteOwnerSettingsWriteSchema = ownerSettings.refine(hasChanges)

export const siteSettingsReceiptSchema = ownerSettings.extend({ ok: z.literal(true) })
  .refine(hasChanges, 'Missing saved settings')
