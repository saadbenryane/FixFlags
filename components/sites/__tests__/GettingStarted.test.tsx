import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { GettingStarted } from '../GettingStarted'
import { GETTING_STARTED as C } from '@/lib/marketing/copy/getting-started'

it('lets a free owner explore a clearly labeled example without a check or subscription', () => {
  render(<GettingStarted paid={false} />)
  expect(screen.getByText(C.example)).toBeVisible()
  expect(screen.getByText(C.steps[0].result)).toBeVisible()
  const flag = screen.getByRole('tab', { name: 'Flag' })
  fireEvent.keyDown(flag, { key: 'ArrowRight' })
  expect(screen.getByText(C.steps[1].result)).toBeVisible()
  fireEvent.click(screen.getByRole('tab', { name: 'Verify' }))
  expect(screen.getByText(C.steps[2].result)).toBeVisible()
  expect(screen.getByText(C.free)).toBeVisible()
  expect(screen.getByText(C.pro)).toBeVisible()
  expect(screen.getByRole('link', { name: C.compare })).toHaveAttribute('href', '/pricing#plans')
})

it('offers a direct path to the real Flag and settings instead of an upgrade for paid owners', () => {
  render(<GettingStarted paid siteId="one" flagId="two" />)
  fireEvent.click(screen.getByText(C.title))
  expect(screen.getByRole('link', { name: C.openFlag })).toHaveAttribute('href', '/sites/one/flags/two')
  expect(screen.getByRole('link', { name: C.settings })).toHaveAttribute('href', '/sites/one/settings')
  expect(screen.queryByText(C.pro)).toBeNull()
})

it('steps through the same signup repair and returns to the URL field without a submission', () => {
  render(<><input id="my-url" /><GettingStarted paid={false} inputId="my-url" /></>)
  const field = screen.getByRole('textbox')
  field.scrollIntoView = vi.fn()
  expect(screen.queryByRole('button', { name: C.try })).toBeNull()
  for (const [i, step] of C.steps.entries()) {
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(step.label)
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName(step.label)
    expect(screen.getByText(step.result)).toBeVisible()
    if (i === C.steps.length - 1) {
      fireEvent.click(screen.getByRole('button', { name: C.try }))
      expect(field).toHaveFocus()
      expect(field.scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    }
    const next = screen.getByRole('button', { name: step.next })
    expect(next).toHaveAttribute('type', 'button')
    fireEvent.click(next)
  }
  expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(C.steps[0].label)
})
