export const LEGACY_LOCKED_PROMPT_TEXT = [
  'Sign up',
  'Create a free account to see evidence and fix instructions.',
  'Sign up to see why this matters and get a fix prompt for your editor.',
  'Sign up to get the fix prompt.',
  'Sign up to see verification steps.',
] as const
const lockedPrompts = new Set<string>(LEGACY_LOCKED_PROMPT_TEXT)

/** Shared by rendered actions, owner commands and operator guidance visibility. */
export function isUsableFixPrompt(prompt: string | null | undefined): prompt is string {
  const trimmed = prompt?.trim()
  return !!trimmed && !lockedPrompts.has(trimmed)
}
