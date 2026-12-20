import { describe, expect, it } from 'vitest'
import { isUsableFixPrompt, LEGACY_LOCKED_PROMPT_TEXT } from '../fix-prompt-text'

describe('copyable fix text', () => {
  it.each([null, undefined, '', ' \n\t', ...LEGACY_LOCKED_PROMPT_TEXT])('rejects %s', text => {
    expect(isUsableFixPrompt(text)).toBe(false)
    if (text) expect(isUsableFixPrompt(`  ${text}\n`)).toBe(false)
  })

  it('allows instructions that refer to a signup button', () => {
    expect(isUsableFixPrompt('Link the Sign up button to /register.')).toBe(true)
  })
})
