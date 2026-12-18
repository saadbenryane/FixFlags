import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SignatureSequence } from '../SignatureSequence'
import { SIGNATURE_SEQUENCE as C } from '@/lib/marketing/copy/signature-sequence'

vi.mock('next/image', () => ({ default: ({ alt, src }: { alt: string; src: string }) => <span role="img" aria-label={alt} data-src={src} /> }))

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('product walkthrough', () => {
  it('defers extra frames until near the story and waits until visible to animate', () => {
    const callbacks = new Map<string, IntersectionObserverCallback>()
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
        callbacks.set(options.rootMargin!, callback)
      }
      observe() {}
      disconnect() {}
    })
    const intersect = (margin: string) => act(() => callbacks.get(margin)!(
      [{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver))
    render(<SignatureSequence />)
    const preview = screen.getByRole('figure')
    expect(preview.querySelectorAll('[data-src]')).toHaveLength(1)
    fireEvent.click(screen.getAllByRole('button')[3])
    expect(screen.getByRole('img', { name: C.phone.afterAlt })).toBeVisible()
    intersect('600px 0px')
    expect(preview.querySelectorAll('[data-src]')).toHaveLength(4)
    expect(preview).not.toHaveAttribute('data-seen')
    intersect('0px')
    expect(preview).toHaveAttribute('data-seen', 'true')
  })

  it('keeps the selected evidence in view until the visitor chooses another step', () => {
    render(<SignatureSequence />)
    const preview = screen.getByRole('figure', { name: C.label })
    expect(preview).toHaveAttribute('data-step', 'check')
    for (const index of [1, 2, 3, 0, 3, 1]) {
      const step = C.steps[index]
      const button = screen.getAllByRole('button')[index]
      fireEvent.click(button)
      fireEvent.scroll(window)
      expect(button).toHaveAttribute('aria-controls', preview.id)
      expect(screen.getByRole('button', { pressed: true })).toBe(button)
      expect(preview).toHaveAttribute('data-step', step.id)
      const layers = preview.querySelectorAll('[data-for][aria-hidden="false"]')
      expect(layers).toHaveLength(1)
      expect(layers[0]).toHaveAttribute('data-for', step.id)
      const verified = step.id === 'verify'
      expect(screen.getByRole('img', { name: verified ? C.phone.afterAlt : C.phone.beforeAlt }))
        .toHaveAttribute('data-src', verified ? C.phone.after : C.phone.before)
      expect(screen.queryByRole('img', { name: verified ? C.phone.beforeAlt : C.phone.afterAlt })).toBeNull()
    }
  })

  it('distinguishes the failure, repair guidance and verified result', () => {
    render(<SignatureSequence />)
    fireEvent.click(screen.getAllByRole('button')[1])
    expect(screen.getByRole('article', { name: C.flag.label })).toHaveTextContent(C.flag.facts[0].value)
    fireEvent.click(screen.getAllByRole('button')[2])
    expect(screen.getByText(C.fix.command)).toBeVisible()
    expect(screen.queryByText('Copied')).toBeNull()
    fireEvent.click(screen.getAllByRole('button')[3])
    const receipt = screen.getByRole('article', { name: C.receipt.stamp })
    for (const row of C.receipt.rows) expect(receipt).toHaveTextContent(row.value)
  })
})
