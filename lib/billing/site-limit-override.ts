// The QA account already holds one Site and needs room for ten more.
export const SITE_LIMIT_OVERRIDE_CAP = 11

export function parseSiteLimitOverrideUserIds(value?: string): string[] {
  if (!value) return []

  return value
    .split(',')
    .map((id) => id.trim())
    .filter((id) => /^[A-Za-z0-9_-]+$/.test(id))
    .slice(0, 3)
}

export function hasSiteLimitOverride(userId: string, allowedUserIds: readonly string[]): boolean {
  return allowedUserIds.includes(userId)
}
