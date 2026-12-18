import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AgentFlagReview, FixPromptCard } from '../FixPromptCard'
import { SITE_DASHBOARD_COPY as C } from '@/lib/marketing/copy/site-dashboard'
import { AI_CONNECTION_PATH } from '@/lib/marketing/copy/ai-connection'

describe('FixPromptCard', () => {
  it('lets an owner connect an agent from the review request', () => {
    render(<AgentFlagReview siteId="site-1" flagId="flag-1" />)
    fireEvent.click(screen.getByText(C.agentReview))
    expect(screen.getByRole('link', { name: C.agentHandoffAction })).toHaveAttribute('href', AI_CONNECTION_PATH)
  })

  it('prepares a read-only agent request without recording a repair or copying website content', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    const onCopy = vi.fn()
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      render(<>
        <FixPromptCard prompt="private contents" onCopy={onCopy} copyLabel="Copy fix" copiedLabel="Copied" />
        <AgentFlagReview siteId="site-1" flagId="flag-1" />
      </>)
      fireEvent.click(screen.getByText(C.agentReview))
      expect(writeText).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Copy review request' }))
      expect(await screen.findByRole('status')).toBeVisible()
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('fixflags.get_flag with {"siteId":"site-1","flagId":"flag-1"}'))
      expect(writeText.mock.calls[0][0]).not.toContain('private contents')
      expect(onCopy).not.toHaveBeenCalled()
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it('keeps the sample card free of the agent handoff', () => {
    render(<FixPromptCard prompt="Fix the cart" onCopy={vi.fn()} copyLabel="Copy fix instructions" copiedLabel="Copied" />)
    expect(screen.queryByRole('link', { name: C.agentHandoffAction })).toBeNull()
  })
})
