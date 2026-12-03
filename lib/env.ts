import { z } from 'zod'
import { validateAuthEnv } from '@/lib/auth/env'
import { validateStripeBillingEnv } from '@/lib/billing/config'
import { hasOpenAIProviderKey, hasAnthropicProviderKey } from '@/lib/audit/llm-keys'
import { logger } from '@/lib/logger'
import { parseSiteLimitOverrideUserIds } from '@/lib/billing/site-limit-override'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_WORKSPACE_ID: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  // TypeSafe System One (Jev). Research-only for now: nothing on the audit
  // path reads it. See scripts/jev-validate.ts.
  TYPESAFE_API_KEY: z.string().optional(),
  OPEN_CODE_API_KEY: z.string().optional(),
  BETTER_AUTH_SECRET: z.string().optional(),
  BETTER_AUTH_URL: z.string().url().optional(),
  NEXT_PUBLIC_APP_URL: z.string().url().optional().or(z.literal('')),
  NEXT_PUBLIC_GA_ID: z
    .string()
    .regex(/^G-[A-Z0-9]+$/, 'NEXT_PUBLIC_GA_ID must be a GA4 Measurement ID (e.g. G-XXXXXXXXXX)')
    .optional()
    .or(z.literal('')),
  PAGESPEED_API_KEY: z.string().optional(),
  CRUX_FIELD_ENABLED: z.enum(['true', 'false']).optional(),
  CRUX_API_KEY: z.string().optional(),
  ANONYMOUS_REVIEW_DEPTH: z.enum(['1', '2']).optional(),
  CRON_SECRET: z.string().optional(),
  R2_BUCKET_NAME: z.string().optional(),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_PUBLIC_URL: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_BUILDER_PRICE_ID: z.string().optional(),
  STRIPE_TEAM_PRICE_ID: z.string().optional(),
  STRIPE_CREDIT_PACK_10_ID: z.string().optional(),
  STRIPE_CREDIT_PACK_25_ID: z.string().optional(),
  STRIPE_CREDIT_PACK_50_ID: z.string().optional(),
  STRIPE_API_VERSION: z.string().default('2025-02-24.acacia'),
  BILLING_REQUIRED: z.enum(['true', 'false']).optional(),
  DEV_SIMULATE_BILLING: z.enum(['true', 'false']).optional(),
  FIXFLAGS_ALLOW_DEGRADED_LOCAL: z.enum(['true', 'false']).optional(),
  DEV_ALLOW_LOCALHOST: z.enum(['true', 'false']).optional(),
  FIXFLAGS_PROCESS_ROLE: z.enum(['web', 'worker']).optional(),
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM_EMAIL: z.string().optional(),
  ADMIN_NOTIFICATION_EMAIL: z.string().email().optional(),
  DEMO_NOTIFY_EMAIL: z.string().email().optional(),
  ADMIN_USER_IDS: z.string().optional().transform(s => s ? s.split(',').map(x => x.trim()).filter(Boolean) : []),
  SITE_LIMIT_OVERRIDE_USER_IDS: z.string().optional().transform(parseSiteLimitOverrideUserIds),
  REQUIRE_EMAIL_VERIFICATION: z.enum(['true', 'false']).default('false').transform(s => s === 'true'),
  SUPPORT_TENANT_SLUG: z.string().optional(),
  SAMPLE_AUDIT_URL: z.string().url().optional().or(z.literal('')),
  NEXT_PUBLIC_SAMPLE_AUDIT_URL: z.string().url().optional().or(z.literal('')),
  JUDGE_PROVIDER_CHAIN: z.string().default('openai,anthropic').transform(s => s.split(',').map(x => x.trim()).filter(Boolean)),
  OPENAI_JUDGE_MODEL: z.string().optional(),
  ANTHROPIC_JUDGE_MODEL: z.string().optional(),
  OPENAI_PRESCRIPTION_MODEL: z.string().optional().transform(value => value?.trim() || undefined),
  ANTHROPIC_PRESCRIPTION_MODEL: z.string().optional().transform(value => value?.trim() || undefined),
  OPENAI_JUDGE_MAX_TOKENS: z.string().optional(),
  // Phase-1 triage (cheap teaser pass). Falls back to the judge provider chain
  // models when unset; small max_tokens keeps the anonymous scan cheap.
  TRIAGE_MODEL: z.string().optional(),
  TRIAGE_MAX_TOKENS: z.string().optional(),
  // Workspace chat config, deliberately separate from judge and triage so a
  // cheap chat model never couples to audit scoring. Defaults to the cheapest
  // viable model per provider. CHAT_BASE_URL lets an OpenAI-compatible gateway
  // (for example the opencode gateway) serve chat.
  CHAT_MODEL: z.string().optional(),
  CHAT_MAX_TOKENS: z.string().optional(),
  CHAT_TIMEOUT_MS: z.string().optional(),
  CHAT_BASE_URL: z.string().url().optional(),
  JUDGE_TIMEOUT_MS: z.string().optional(),
  OPENAI_JUDGE_IMAGE_DETAIL: z.enum(['low', 'high', 'auto']).optional(),
  CRITICAL_PATH_CONCURRENCY: z.string().optional(),
  AUDIT_WORKER_CONCURRENCY: z.string().optional(),
  // Ad-platform conversion tracking (Workstream D). All optional; each feature
  // is gated on presence, mirroring NEXT_PUBLIC_GA_ID.
  NEXT_PUBLIC_GOOGLE_ADS_ID: z.string().optional(),
  NEXT_PUBLIC_GOOGLE_ADS_SIGNUP_LABEL: z.string().optional(),
  NEXT_PUBLIC_META_PIXEL_ID: z.string().optional(),
  META_CAPI_TOKEN: z.string().optional(),
  SHOPIFY_API_KEY: z.string().optional(),
  SHOPIFY_API_SECRET: z.string().optional(),
  SHOPIFY_REQUIRED: z.enum(['true', 'false']).optional(),
  FIXFLAGS_SHOPIFY_FIXTURE: z.enum(['true', '1', 'false']).optional(),
})

export type Env = z.infer<typeof envSchema>

let _env: Env | null = null
let _envError: Error | null = null

function parseEnv(): Env {
  const result = envSchema.safeParse(process.env)
  if (!result.success) {
    const formatted = result.error.issues
      .map((e) => `  ${e.path.join('.')}: ${e.message}`)
      .join('\n')
    throw new Error(`Environment validation failed:\n${formatted}`)
  }
  return result.data
}

try {
  _env = parseEnv()
} catch (e) {
  _envError = e instanceof Error ? e : new Error(String(e))
}

export function getEnv(): Env {
  if (_envError) throw _envError
  if (!_env) {
    _env = parseEnv()
  }
  return _env
}

const R2_STORAGE_VARS = [
  'R2_BUCKET_NAME',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_PUBLIC_URL',
] as const

function missingStorageVars(): string[] {
  return R2_STORAGE_VARS.filter((k) => !process.env[k])
}

const PRODUCTION_FEATURE_VARS = [
  'PAGESPEED_API_KEY',
  'CRON_SECRET',
  'RESEND_API_KEY',
  'RESEND_FROM_EMAIL',
  'ADMIN_NOTIFICATION_EMAIL',
] as const

export function missingProductionLaunchVars(): string[] {
  const missing = PRODUCTION_FEATURE_VARS.filter((key) => !process.env[key]) as string[]
  missing.push(...missingStorageVars())
  if (!isAiProviderConfigured()) missing.push('OPENAI_API_KEY or ANTHROPIC_API_KEY')
  return missing
}

/** Whether production screenshot storage (R2) is fully configured. */
export function isProdStorageConfigured(): boolean {
  return missingStorageVars().length === 0
}

/** Whether at least one LLM provider key is set for triage and prescription. */
export function isAiProviderConfigured(): boolean {
  return Boolean(hasOpenAIProviderKey() || hasAnthropicProviderKey())
}

export function isExplicitLocalDegradedMode(): boolean {
  if (process.env.FIXFLAGS_ALLOW_DEGRADED_LOCAL !== 'true') return false
  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.BETTER_AUTH_URL
  if (!configuredUrl) return false
  try {
    const hostname = new URL(configuredUrl).hostname
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
  } catch {
    return false
  }
}

export function validateWorkerEnv(): void {
  if (process.env.FIXFLAGS_PROCESS_ROLE !== 'worker') {
    throw new Error('Worker runtime requires FIXFLAGS_PROCESS_ROLE=worker')
  }
  const required = ['DATABASE_URL', 'REDIS_URL'] as const
  const missing = required.filter((k) => !process.env[k])
  if (missing.length > 0) {
    // Fatal: the worker cannot process a single job without the database and
    // queue. There is nothing to degrade to.
    throw new Error(`Missing required env vars: ${missing.join(', ')}`)
  }
  const localDegraded = isExplicitLocalDegradedMode()
  if (!isAiProviderConfigured()) {
    const message =
      '[env] No OPENAI_API_KEY or ANTHROPIC_API_KEY set. Triage and prescription ' +
      'are disabled; audits will complete with deterministic checks only.'
    logger.warn(message)
  }
  if (!process.env.PAGESPEED_API_KEY) {
    const message =
      '[env] No PAGESPEED_API_KEY set. PageSpeed calls use IP-based quota and ' +
      'may encounter rate limits. Missing measurements remain unknown; other checks continue. ' +
      'Set PAGESPEED_API_KEY for reliable provider access.'
    logger.warn(message)
  }
  if (process.env.NODE_ENV === 'production' && !localDegraded) {
    if (!isProdStorageConfigured()) {
      logger.warn(
        '[env] R2 screenshot storage is NOT configured in production ' +
          `(missing: ${missingStorageVars().join(', ')}). Capture storage is unavailable; other checks continue.`
      )
    }
  } else {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.BETTER_AUTH_URL
    if (!appUrl) {
      throw new Error(
        'Missing NEXT_PUBLIC_APP_URL (or BETTER_AUTH_URL), required for local screenshot URLs'
      )
    }
  }
}

export function validateProductionEnv(): void {
  if (process.env.NODE_ENV !== 'production') return
  if (process.env.NEXT_PHASE === 'phase-production-build') return
  if (process.env.FIXFLAGS_PROCESS_ROLE !== 'web') {
    throw new Error('Web runtime requires FIXFLAGS_PROCESS_ROLE=web')
  }
  getEnv()
  const missingRuntime = ['DATABASE_URL', 'REDIS_URL'].filter(
    (key) => !process.env[key]
  )
  if (missingRuntime.length > 0) {
    throw new Error(`Missing required env vars: ${missingRuntime.join(', ')}`)
  }
  if (isExplicitLocalDegradedMode()) {
    logger.warn('[env] Explicit localhost degraded mode enabled; launch readiness remains unavailable.')
    return
  }
  validateAuthEnv()
  const missing = missingProductionLaunchVars()
  if (missing.length > 0) {
    logger.warn(
      `[env] Production launch configuration is incomplete. Missing: ${missing.join(', ')}.`
    )
  }
  validateStripeBillingEnv()
}

export function getRedisUrl(): string {
  if (process.env.REDIS_URL) return process.env.REDIS_URL
  if (process.env.NODE_ENV === 'production') {
    throw new Error('REDIS_URL is required in production')
  }
  return 'redis://localhost:6379'
}
