import { describe, expect, it } from 'vitest'
import { assessPostgresVolume } from '../postgres-volume'

const minute = 60_000
const now = Date.parse('2026-12-02T05:00:00Z')
const volume = { id: 'current-mount', volumeId: 'database-volume', sizeMB: 5000 }

function sample(value: number, minutesAgo = 0) {
  return { ts: (now - minutesAgo * minute) / 1000, value }
}

function metrics(...points: ReturnType<typeof sample>[]) {
  return [{
    measurement: 'DISK_USAGE_GB',
    tags: { volumeId: volume.volumeId, volumeInstanceId: volume.id },
    values: points,
  }]
}

function trend() {
  return Array.from({ length: 73 }, (_, index) => sample(3.7 - index / 300, index * 10))
}

describe('PostgreSQL volume assessment', () => {
  it.each([
    [3.499, 'ok'],
    [3.5, 'warning'],
    [4.249, 'warning'],
    [4.25, 'urgent'],
  ])('classifies a current %s GB sample as %s', (value, status) => {
    expect(assessPostgresVolume(volume, metrics(sample(value)), now)).toMatchObject({
      status, reason: 'usage', usedMB: value * 1000, capacityMB: 5000, trendHours: null,
    })
  })

  it('escalates earlier when a sustained net increase projects exhaustion within 72 hours', () => {
    expect(assessPostgresVolume(volume, metrics(...trend()), now)).toMatchObject({
      status: 'urgent', reason: 'estimated_exhaustion', trendHours: 12, estimatedHoursToFull: 65,
    })
  })

  it('uses the current measurement when the history contained a missing or zero point', () => {
    const history = trend()
    for (const midpoint of [[], [sample(0, 360)]]) {
      expect(assessPostgresVolume(volume, metrics(
        ...history.slice(0, 36), ...midpoint, ...history.slice(37),
      ), now)).toMatchObject({ status: 'warning', reason: 'usage', trendHours: null })
    }
  })

  it('leaves the projection empty when disk usage is falling', () => {
    const history = Array.from({ length: 73 }, (_, index) => sample(3.7 + index / 300, index * 10))
    expect(assessPostgresVolume(volume, metrics(...history), now)).toMatchObject({
      status: 'warning', trendHours: 12, estimatedHoursToFull: null,
    })
  })

  it('ignores untagged measurements and usage from an old mount of the same volume', () => {
    const current = metrics(sample(4.26, 3))[0]!
    const untagged = { ...current, values: [sample(1)], tags: { volumeId: null, volumeInstanceId: null } }
    const previous = { ...current, values: [sample(1)], tags: { ...current.tags, volumeInstanceId: 'old-mount' } }
    expect(assessPostgresVolume(volume, [untagged, previous, current], now)).toMatchObject({ status: 'urgent', usedMB: 4260 })
    expect(assessPostgresVolume(volume, [untagged, previous], now)).toEqual({ status: 'unknown', reason: 'missing_sample' })
    expect(assessPostgresVolume(volume, [current, current], now)).toEqual({ status: 'unknown', reason: 'invalid_metrics' })
  })

  it('never treats missing, zero, conflicting, future or stale observations as healthy', () => {
    expect(assessPostgresVolume(volume, metrics(), now)).toEqual({ status: 'unknown', reason: 'missing_sample' })
    expect(assessPostgresVolume(volume, metrics(sample(0), sample(3, 4)), now))
      .toEqual({ status: 'unknown', reason: 'missing_sample' })
    expect(assessPostgresVolume(volume, metrics(sample(3, 16)), now))
      .toEqual({ status: 'unknown', reason: 'stale_sample' })
    for (const observations of [metrics(sample(3, -1)), metrics(sample(3), sample(4)), { DISK_USAGE_GB: [] }]) {
      expect(assessPostgresVolume(volume, observations, now))
        .toEqual({ status: 'unknown', reason: 'invalid_metrics' })
    }
  })

  it('identifies an unavailable provider measurement', () => {
    expect(assessPostgresVolume(volume, undefined, now))
      .toEqual({ status: 'unknown', reason: 'metrics_unavailable' })
  })
})
