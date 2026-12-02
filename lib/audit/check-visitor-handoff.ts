export const CHECK_VISITOR_HANDOFF = {
  header: 'x-fixflags-check-visitor',
  version: '1',
  preparedStatus: 409,
  preparedCode: 'CHECK_VISITOR_PREPARED',
} as const

export function isCheckVisitorPrepared(status: number, body: unknown) {
  return status === CHECK_VISITOR_HANDOFF.preparedStatus && !!body && typeof body === 'object' &&
    'code' in body && body.code === CHECK_VISITOR_HANDOFF.preparedCode
}
