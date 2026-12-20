'use client'

import type { Route } from 'next'
import { RouteErrorPage, type RouteErrorBoundaryProps } from '@/components/ui/route-error-page'
import { TextLink } from '@/components/ui/text-link'
import { HELP_CENTER } from '@/lib/marketing/copy/brand'
import { SYSTEM_COPY } from '@/lib/marketing/copy/errors'

export default function DocsError({
  error,
  reset,
  retry,
}: RouteErrorBoundaryProps) {
  return (
    <RouteErrorPage
      error={error}
      reset={reset}
      retry={retry}
      event="ui.docs.error"
      title={SYSTEM_COPY.errors.docs.title}
      description={SYSTEM_COPY.errors.docs.body}
      returnHref="/docs"
      returnLabel={SYSTEM_COPY.actions.docsHome}
      shell="none"
    >
      <p className="text-sm text-muted-foreground">
        <TextLink href={'/docs/troubleshooting' as Route}>Troubleshooting guide</TextLink>
        {' · '}
        <TextLink href="/help">{HELP_CENTER.label}</TextLink>
      </p>
    </RouteErrorPage>
  )
}
