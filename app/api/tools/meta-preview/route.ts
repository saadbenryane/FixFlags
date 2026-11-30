import { NextRequest, NextResponse } from 'next/server'
import { checkMetaPreview } from '@/lib/tools/meta-preview'
import { apiError, handleRouteError } from '@/lib/api/errors'
import { enforceRateLimit, requestClientId } from '@/lib/security/rate-limit'

export async function POST(req: NextRequest) {
  try {
    const clientId = requestClientId(req.headers)
    await enforceRateLimit({ scope: 'tool-meta-preview', identifier: clientId, limit: 20, windowSeconds: 60, onRedisDown: 'reject' })

    const { url } = await req.json()
    if (!url || typeof url !== 'string') {
      return apiError('URL is required', 400)
    }

    const result = await checkMetaPreview(url)
    return NextResponse.json(result)
  } catch (error) {
    return handleRouteError(error, 'Failed to check meta preview')
  }
}
