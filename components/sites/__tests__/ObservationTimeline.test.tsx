import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { FLAG_PAGE_COPY as C } from '@/lib/marketing/copy/flag-page'
import { ObservationTimeline } from '../ObservationTimeline'

const last = '2026-12-17T23:50:00Z'
const failure = '2026-12-18T00:05:00Z'

describe('ObservationTimeline', () => {
  it('shows the interval between observations and only an intervening deployment', () => {
    render(<ObservationTimeline explain lastPassedAt={last} detectedAt={failure} releaseReportedAt="2026-12-18T00:02:00Z" />)
    expect(screen.getByText('15m between checks.')).toBeVisible()
    expect(screen.getByText(C.deploymentContext)).toBeVisible()
    expect(screen.getAllByRole('term').map(el => el.textContent)).toEqual([C.lastPassed, C.deployed, C.detected])
  })
  it.each([last, failure, 'invalid', '2026-12-19T00:05:00Z'])('excludes a deployment outside the window (%s)', date => {
    render(<ObservationTimeline explain lastPassedAt={last} detectedAt={failure} releaseReportedAt={date} />)
    expect(screen.queryByText(C.deployed)).toBeNull()
    expect(screen.getByText(C.observationWindow)).toBeVisible()
  })
  it('does not imply a prior success when dates are reversed', () => {
    render(<ObservationTimeline explain lastPassedAt={failure} detectedAt={last} />)
    expect(screen.getByText(C.singleObservation)).toBeVisible()
    expect(screen.queryByText(C.lastPassed)).toBeNull()
  })
})
