import { describe, expect, it } from 'vitest'
import { nextCheckLabel, scheduleFromWatch, scheduleInterval, watchNextCheck } from '../monitoring-schedule'
import { watchScheduleSchema } from '../watch-schedule'
import { calcWatchNextRun } from '@/lib/audit/watch-interval'

describe('monitoring schedule presentation', () => {
  it('shows the remaining daily interval after a check 15 minutes ago', () => {
    expect(nextCheckLabel('2026-10-12T09:00:00.000Z', Date.parse('2026-10-11T09:15:00.000Z'))).toBe('Next check in 23 hours and 45 minutes')
    expect(nextCheckLabel('2026-10-14T09:00:00.000Z', Date.parse('2026-10-11T09:15:00.000Z'))).toBe('Next check in 2 days, 23 hours, and 45 minutes')
  })

  it('distinguishes due, overdue, absent and invalid schedules', () => {
    const scheduled = '2026-10-11T09:00:00.000Z'
    expect(nextCheckLabel(scheduled, Date.parse(scheduled))).toBe('Next check due now')
    expect(nextCheckLabel(scheduled, Date.parse('2026-10-11T09:05:00.000Z'))).toBe('Next check due now')
    expect(nextCheckLabel(scheduled, Date.parse('2026-10-11T09:05:00.001Z'))).toBe('Scheduled check overdue')
    expect(nextCheckLabel(null, 0)).toBe('No next check scheduled')
    expect(nextCheckLabel('invalid', 0)).toBe('No next check scheduled')
  })

  it.each([
    ['paused', 'Scheduled checks are paused.'],
    ['off', 'No next check scheduled'],
    ['quota', 'No next check scheduled'],
  ] as const)('keeps a retained due date out of the %s schedule disclosure', (state, label) => {
    expect(watchNextCheck(state, '2026-10-12T09:00:00.000Z')).toBe(label)
  })

  it('maps preset and custom schedules to live intervals', () => {
    expect(scheduleInterval({ every: 3, unit: 'hours' })).toBe('custom')
    expect(scheduleInterval({ every: 3, unit: 'days' })).toBe('custom')
    expect(scheduleInterval({ every: 1, unit: 'hours' })).toBe('hourly')
    expect(scheduleInterval({ every: 1, unit: 'days' })).toBe('daily')
    expect(scheduleInterval({ every: 7, unit: 'days' })).toBe('weekly')
    expect(scheduleInterval(null)).toBeNull()
  })

  it('restores custom timing and calculates the worker next run', () => {
    const now = new Date('2026-10-11T09:00:00.000Z')
    expect(scheduleFromWatch('custom', 180)).toEqual({ every: 3, unit: 'hours' })
    expect(scheduleFromWatch('custom', 4320)).toEqual({ every: 3, unit: 'days' })
    expect(calcWatchNextRun('custom', now, 180).toISOString()).toBe('2026-10-11T12:00:00.000Z')
    expect(calcWatchNextRun('custom', now, 4320).toISOString()).toBe('2026-10-14T09:00:00.000Z')
    expect(calcWatchNextRun('hourly', now).toISOString()).toBe('2026-10-11T10:00:00.000Z')
  })

  it.each([undefined, 0, -60, 30, 61, 90, 180.5, 3679260])('rejects invalid custom minutes %s', everyMinutes => {
    expect(watchScheduleSchema.safeParse({ interval: 'custom', everyMinutes }).success).toBe(false)
  })
})
