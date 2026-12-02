import { z } from 'zod'
import { storagePressure } from './storage-pressure'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const MAX_SAMPLE_AGE_MS = 15 * MINUTE_MS
const MIN_TREND_DURATION_MS = 12 * HOUR_MS
const MAX_TREND_DURATION_MS = 24 * HOUR_MS
const URGENT_HEADROOM_HOURS = 72

const diskSeries = z.array(z.object({
  measurement: z.string(),
  tags: z.object({
    volumeId: z.string().nullable(),
    volumeInstanceId: z.string().nullable(),
  }),
  values: z.array(z.object({
    ts: z.number().int(),
    value: z.number().nonnegative(),
  })).max(1500),
}))

export interface PostgresVolume {
  id: string
  volumeId: string
  sizeMB: number
}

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
  volume: PostgresVolume,
  metrics: unknown,
  now: number,
): PostgresVolumeAssessment {
  if (metrics === undefined) return { status: 'unknown', reason: 'metrics_unavailable' }
  const parsedMetrics = diskSeries.safeParse(metrics)
  if (!parsedMetrics.success) return { status: 'unknown', reason: 'invalid_metrics' }
  const matching = parsedMetrics.data.filter(series => series.measurement === 'DISK_USAGE_GB'
    && series.tags.volumeId === volume.volumeId && series.tags.volumeInstanceId === volume.id)
  const [disk] = matching
  if (!disk) return { status: 'unknown', reason: 'missing_sample' }
  if (matching.length !== 1) return { status: 'unknown', reason: 'invalid_metrics' }

  const byTime = new Map<number, Sample>()
  for (const sample of disk.values) {
    const time = sample.ts * 1000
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
