import type { Result } from 'axe-core'

export function accessibilityFailures(violations: Result[]) {
  return violations.flatMap(violation => violation.nodes.map(node => `${violation.id}: ${node.target.join(' ')}`))
}
