import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { PRO_FEATURES, PRO_MONITORING } from '@/lib/marketing/copy/pro-monitoring'
import { SiteMonitoringOffer } from '../SiteMonitoringOffer'

it('shows the same Pro inclusions as Pricing before sending an owner to early access', () => {
  render(<SiteMonitoringOffer />)
  const summary = screen.getByText('What Pro includes')
  expect(summary.closest('details')).not.toHaveAttribute('open')
  fireEvent.click(summary)
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(PRO_FEATURES)
  expect(screen.getByText('Problem and recovery emails')).toBeVisible()
  expect(screen.getByText(PRO_MONITORING.priceLine)).toBeVisible()
  expect(screen.getByRole('link', { name: 'Get early access' })).toHaveAttribute('href', '/waitlist/pro')
})
