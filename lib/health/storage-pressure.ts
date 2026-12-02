/** 70% starts an investigation and 85% is urgent, as in the storage runbook. */
export function storagePressure(ratio: number): 'ok' | 'warning' | 'urgent' {
  return ratio >= 0.85 ? 'urgent' : ratio >= 0.7 ? 'warning' : 'ok'
}
