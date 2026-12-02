import { z } from 'zod'
import { storagePressure } from './storage-pressure'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const MAX_SAMPLE_AGE_MS = 15 * MINUTE_MS
const MIN_TREND_DURATION_MS = 12 * HOUR_MS
const MAX_TREND_DURATION_MS = 24 * HOUR_MS
const URGENT_HEADROOM_HOURS = 72

const volumeInventory = z.object({
  project: z.literal('FixFlags'),
  environment: z.literal('production'),
  volumes: z.array(z.object({
    serviceName: z.string().nullable(),
    sizeMB: z.number().positive(),
    status: z.string(),
    isPendingDeletion: z.boolean(),
    deletedAt: z.string().nullable(),
  })),
})

const volumeMetrics = z.object({
  service: z.literal('Postgres'),
  environment: z.literal('production'),
  measurements: z.object({
    DISK_USAGE_GB: z.array(z.object({
      ts: z.iso.datetime({ offset: true }),
      value: z.number().nonnegative(),
    })).max(1500),
  }),
})

type UnknownReason = 'inventory_unavailable' | 'metrics_unavailable' | 'invalid_inventory'
  | 'volume_unconfirmed' | 'invalid_metrics' | 'missing_sample' | 'stale_sample'

export type PostgresVolumeAssessment =
  | { status: 'unknown'; reason: UnknownReason }
  | {
    status: ReturnType<typeof storagePressure>
    reason: 'usage' | 'estimated_exhaustion'
    sampleAt: string
    usedMB: number
    capacityMB: number
    usedPercent: number
    trendHours: number | null
    estimatedHoursToFull: number | null
  }

interface Sample {
  time: number
  usedMB: number
}

function recentTrend(samples: Sample[], latest: Sample, capacityMB: number) {
  let oldest = latest
  for (let index = samples.length - 2; index >= 0; index -= 1) {
    const sample = samples[index]!
    if (sample.usedMB === 0 || oldest.time - sample.time > MAX_SAMPLE_AGE_MS
      || latest.time - sample.time > MAX_TREND_DURATION_MS) break
    oldest = sample
  }
  const durationMs = latest.time - oldest.time
  if (durationMs < MIN_TREND_DURATION_MS) {
    return { trendHours: null, estimatedHoursToFull: null }
  }
  const trendHours = durationMs / HOUR_MS
  const growthMB = latest.usedMB - oldest.usedMB
  const estimatedHoursToFull = growthMB > 0
    ? Math.max(0, capacityMB - latest.usedMB) * trendHours / growthMB
    : null
  return { trendHours, estimatedHoursToFull }
}

export function assessPostgresVolume(
  inventory: unknown,
  metrics: unknown,
  now: number,
): PostgresVolumeAssessment {
  if (inventory === undefined) return { status: 'unknown', reason: 'inventory_unavailable' }
  const parsedInventory = volumeInventory.safeParse(inventory)
  if (!parsedInventory.success) return { status: 'unknown', reason: 'invalid_inventory' }
  const attached = parsedInventory.data.volumes.filter(volume =>
    volume.serviceName === 'Postgres' && !volume.isPendingDeletion && volume.deletedAt === null,
  )
  const [volume] = attached
  if (attached.length !== 1 || volume?.status !== 'Ready') {
    return { status: 'unknown', reason: 'volume_unconfirmed' }
  }

  if (metrics === undefined) return { status: 'unknown', reason: 'metrics_unavailable' }
  const parsedMetrics = volumeMetrics.safeParse(metrics)
  if (!parsedMetrics.success) return { status: 'unknown', reason: 'invalid_metrics' }
  const byTime = new Map<number, Sample>()
  for (const sample of parsedMetrics.data.measurements.DISK_USAGE_GB) {
    const time = Date.parse(sample.ts)
    const usedMB = sample.value * 1000
    const previous = byTime.get(time)
    if (!Number.isFinite(time) || time > now || !Number.isFinite(usedMB)
      || (previous && previous.usedMB !== usedMB)) {
      return { status: 'unknown', reason: 'invalid_metrics' }
    }
    byTime.set(time, { time, usedMB })
  }
  const samples = [...byTime.values()].sort((left, right) => left.time - right.time)
  const latest = samples.at(-1)
  if (!latest || latest.usedMB === 0) return { status: 'unknown', reason: 'missing_sample' }
  if (now - latest.time > MAX_SAMPLE_AGE_MS) return { status: 'unknown', reason: 'stale_sample' }

  const capacityMB = volume.sizeMB
  const ratio = latest.usedMB / capacityMB
  const pressure = storagePressure(ratio)
  const trend = recentTrend(samples, latest, capacityMB)
  const earlyUrgency = pressure !== 'urgent' && trend.estimatedHoursToFull !== null
    && trend.estimatedHoursToFull <= URGENT_HEADROOM_HOURS
  return {
    status: earlyUrgency ? 'urgent' : pressure,
    reason: earlyUrgency ? 'estimated_exhaustion' : 'usage',
    sampleAt: new Date(latest.time).toISOString(),
    usedMB: latest.usedMB,
    capacityMB,
    usedPercent: ratio * 100,
    ...trend,
  }
}
