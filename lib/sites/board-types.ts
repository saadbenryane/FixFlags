/** Shared presentation data. Domain projections do not depend on UI modules. */
export type BoardSummaryItem = {
  id?: string
  label: string
  value: number | string
  format?: 'status'
  detail?: string
  accessibleDetail?: string
  interactive?: boolean
  state: 'attention' | 'healthy' | 'unknown'
}

export type ToolState = 'healthy' | 'attention'
export type ToolItem = {
  name: string
  detail?: string
  state: ToolState
  status: string
  suggested?: boolean
  actionLabel?: string
  actionHref?: string
  actionDisabled?: boolean
}
