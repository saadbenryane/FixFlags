import { describe, expect, it } from 'vitest'
import { assessPostgresVolume } from '../postgres-volume'

const minute = 60_000
const now = Date.parse('2026-12-02T05:00:00Z')
const volume = {
  serviceName: 'Postgres',
  sizeMB: 5000,
  status: 'Ready',
  isPendingDeletion: false,
  deletedAt: null,
}
const inventory = { project: 'FixFlags', environment: 'production', volumes: [volume] }

function sample(value: number, minutesAgo = 0) {
  return { ts: new Date(now - minutesAgo * minute).toISOString(), value }
}

function metrics(...points: ReturnType<typeof sample>[]) {
  return { service: 'Postgres', environment: 'production', measurements: { DISK_USAGE_GB: points } }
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
    expect(assessPostgresVolume(inventory, metrics(sample(value)), now)).toMatchObject({
      status, reason: 'usage', usedMB: value * 1000, capacityMB: 5000, trendHours: null,
    })
  })

  it('escalates earlier when a sustained net increase projects exhaustion within 72 hours', () => {
    expect(assessPostgresVolume(inventory, metrics(...trend()), now)).toMatchObject({
      status: 'urgent', reason: 'estimated_exhaustion', trendHours: 12, estimatedHoursToFull: 65,
    })
  })

  it('uses the current measurement when the history contained a missing or zero point', () => {
    const history = trend()
    for (const midpoint of [[], [sample(0, 360)]]) {
      expect(assessPostgresVolume(inventory, metrics(
        ...history.slice(0, 36), ...midpoint, ...history.slice(37),
      ), now)).toMatchObject({ status: 'warning', reason: 'usage', trendHours: null })
    }
  })

  it('leaves the projection empty when disk usage is falling', () => {
    const history = Array.from({ length: 73 }, (_, index) => sample(3.7 + index / 300, index * 10))
    expect(assessPostgresVolume(inventory, metrics(...history), now)).toMatchObject({
      status: 'warning', trendHours: 12, estimatedHoursToFull: null,
    })
  })

  it('requires one ready attached volume in the intended environment', () => {
    for (const volumes of [[], [volume, volume], [{ ...volume, status: 'Pending' }]]) {
      expect(assessPostgresVolume({ ...inventory, volumes }, metrics(sample(3)), now)).toEqual({
        status: 'unknown', reason: 'volume_unconfirmed',
      })
    }
    expect(assessPostgresVolume({ ...inventory, environment: 'staging' }, metrics(sample(3)), now))
      .toEqual({ status: 'unknown', reason: 'invalid_inventory' })
  })

  it('never treats missing, zero, conflicting, future or stale observations as healthy', () => {
    expect(assessPostgresVolume(inventory, metrics(), now)).toEqual({ status: 'unknown', reason: 'missing_sample' })
    expect(assessPostgresVolume(inventory, metrics(sample(0), sample(3, 4)), now))
      .toEqual({ status: 'unknown', reason: 'missing_sample' })
    expect(assessPostgresVolume(inventory, metrics(sample(3, 16)), now))
      .toEqual({ status: 'unknown', reason: 'stale_sample' })
    for (const observations of [metrics(sample(3, -1)), metrics(sample(3), sample(4)), { ...metrics(sample(3)), service: 'Redis' }]) {
      expect(assessPostgresVolume(inventory, observations, now))
        .toEqual({ status: 'unknown', reason: 'invalid_metrics' })
    }
  })

  it('identifies which independent provider read was unavailable', () => {
    expect(assessPostgresVolume(undefined, metrics(sample(3)), now))
      .toEqual({ status: 'unknown', reason: 'inventory_unavailable' })
    expect(assessPostgresVolume(inventory, undefined, now))
      .toEqual({ status: 'unknown', reason: 'metrics_unavailable' })
  })
})
