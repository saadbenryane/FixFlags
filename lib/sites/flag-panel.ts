import { z } from 'zod'
import { supportingObservationViewSchema } from '@/lib/audit/flag-observations'
import { FLAG_VERIFICATION_FEEDBACK_RESULTS } from './flag-resolution'

export const flagVerificationStatusSchema = z.object({ auditId: z.string().min(1), verifying: z.boolean() }).strict()

/** Only the public evidence needed by the dashboard, never Site or account records. */
export const siteFlagPanelSchema = z.object({
  flag: z.object({
    id: z.string(), sourceFlagId: z.string().nullable(), sourceAuditId: z.string(),
    checkId: z.string().nullable(), recordedAt: z.string().datetime().optional(),
    problem: z.string(), evidence: z.string(), evidenceMissing: z.boolean(),
    whyItMatters: z.string(), expectedBehavior: z.string(), fix: z.string(),
    repairGuidance: z.enum(['ready', 'pending', 'unavailable']),
    pageUrl: z.string().nullable(), affectedPaths: z.array(z.string()), viewport: z.string().nullable(),
    supportingObservations: z.array(supportingObservationViewSchema), supportingEvidenceUnreadable: z.boolean(),
    performanceEvidenceSource: z.enum(['lab', 'field']).nullable(),
    verifying: z.boolean(), status: z.string(),
    activeVerificationAuditId: z.string().min(1).nullable().optional(),
    verificationFeedback: z.object({ result: z.enum(FLAG_VERIFICATION_FEEDBACK_RESULTS), checkedAt: z.string().datetime().nullable() }).nullable().optional(),
  }),
  missingPage: z.object({
    path: z.string(), status: z.number().int(),
    lastPassedAt: z.string().datetime().optional(), detectedAt: z.string().datetime().optional(),
  }).optional(),
  fromRelease: z.boolean().optional(),
  releaseReportedAt: z.string().datetime().optional(),
  capture: z.object({ url: z.string(), recordedAt: z.string() }).nullable(),
})
export type SiteFlagPanelData = z.infer<typeof siteFlagPanelSchema>
