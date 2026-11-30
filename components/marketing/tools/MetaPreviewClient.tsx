'use client'

import { useState } from 'react'
import { ExternalLink, ImageIcon, CheckCircle2, XCircle } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Heading } from '@/components/ui/typography'
import { SYSTEM_COPY, TOOLS } from '@/lib/marketing/copy-barrel'
import { AuditInput } from '@/components/audit/AuditInput'
import { parseApiErrorResponse } from '@/lib/api/parse-error'
import { trackToolInteraction, type ToolResultOutcome } from '@/lib/analytics/events'
import { ToolUrlForm } from '@/components/marketing/tools/ToolUrlForm'

interface MetaPreviewResult {
  url: string
  title: string | null
  description: string | null
  ogImage: string | null
  ogTitle: string | null
  ogDescription: string | null
  twitterCard: string | null
  twitterImage: string | null
  favicon: string | null
  hasCanonical: boolean
  hasRobots: boolean
  statusCode: number | null
  error: string | null
}

interface MetaFieldProps {
  label: string
  value: string | null
  missingLabel?: string
}

function MetaField({ label, value, missingLabel = 'Not set' }: MetaFieldProps) {
  return (
    <div className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-2 text-sm">
      <span className="break-words font-medium text-muted-foreground">{label}</span>
      {value ? (
        <span className="break-all">{value}</span>
      ) : (
        <span className="flex items-center gap-1.5 text-destructive">
          <XCircle className="h-3.5 w-3.5" aria-hidden />
          {missingLabel}
        </span>
      )}
    </div>
  )
}

function SocialPreview({ result }: { result: MetaPreviewResult }) {
  const displayTitle = result.ogTitle ?? result.title ?? 'No title'
  const displayDesc = result.ogDescription ?? result.description ?? 'No description'
  const hasImage = !!result.ogImage

  return (
    <Card variant="solid" className="overflow-hidden">
      <div className="aspect-[1.91/1] bg-muted flex items-center justify-center">
        {hasImage ? (
          /* eslint-disable-next-line @next/next/no-img-element -- external user-supplied URL */
          <img
            src={result.ogImage!}
            alt="Social preview"
            loading="lazy"
            referrerPolicy="no-referrer"
            width={1200}
            height={630}
            className="h-full w-full object-cover"
            onError={(e) => {
              (e.target as HTMLImageElement).style.display = 'none'
            }}
          />
        ) : (
          <div className="flex flex-col items-center gap-2 text-muted-foreground">
            <ImageIcon className="h-8 w-8" aria-hidden />
            <span className="text-xs">No og:image</span>
          </div>
        )}
      </div>
      <div className="space-y-1 p-3">
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{result.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</p>
        <p className="font-semibold leading-snug">{displayTitle}</p>
        <p className="text-sm leading-snug text-muted-foreground line-clamp-2">{displayDesc}</p>
      </div>
    </Card>
  )
}

export function MetaPreviewClient() {
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<MetaPreviewResult | null>(null)
  const [error, setError] = useState('')

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setResult(null)

    const normalized = url.trim()
    if (!normalized) {
      setError('Enter a URL')
      return
    }

    setLoading(true)
    trackToolInteraction('meta-preview', 'submitted')
    let outcome: ToolResultOutcome = 'network_error'
    try {
      const res = await fetch('/api/tools/meta-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: normalized }),
      })
      outcome = 'response_error'
      if (!res.ok) {
        outcome = 'api_error'
        const err = await parseApiErrorResponse(res)
        setError(err.message)
        return
      }
      const data = await res.json()
      // Tool routes return domain failures as HTTP 200 with an error field.
      if (data.error) {
        outcome = 'application_error'
        setError(SYSTEM_COPY.errors.genericRetry)
        return
      }
      outcome = 'succeeded'
      setResult(data)
    } catch {
      setError(SYSTEM_COPY.errors.genericRetry)
    } finally {
      trackToolInteraction('meta-preview', outcome)
      setLoading(false)
    }
  }

  const copy = TOOLS.metaPreview

  return (
    <>
      <div className="space-y-4 text-center">
        <Badge variant="secondary" className="mx-auto w-fit">{copy.badge}</Badge>
        <Heading as="h1" className="text-3xl md:text-4xl">{copy.heading}</Heading>
        <p className="text-base leading-relaxed text-muted-foreground">{copy.subhead}</p>
      </div>

      <ToolUrlForm
        url={url}
        onUrlChange={(value) => { setUrl(value); setError('') }}
        onSubmit={handleSubmit}
        loading={loading}
        error={error}
        ctaLabel={copy.ctaCheck}
        loadingLabel="Checking..."
      />

      {result && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <Card variant="strong" className="min-w-0 p-5">
              <h2 className="mb-4 text-sm font-semibold text-muted-foreground">{copy.socialPreviewHeading}</h2>
              <SocialPreview result={result} />
            </Card>

            <Card variant="strong" className="min-w-0 p-5">
              <h2 className="mb-4 text-sm font-semibold text-muted-foreground">{copy.metaTagsHeading}</h2>
              <div className="space-y-3">
                <MetaField label={copy.metaFieldLabels.title} value={result.title} />
                <MetaField label={copy.metaFieldLabels.description} value={result.description} />
                <MetaField label={copy.metaFieldLabels.ogTitle} value={result.ogTitle} />
                <MetaField label={copy.metaFieldLabels.ogDescription} value={result.ogDescription} />
                <MetaField label={copy.metaFieldLabels.ogImage} value={result.ogImage} missingLabel={copy.missing} />
                <MetaField label={copy.metaFieldLabels.twitterCard} value={result.twitterCard} />
                <MetaField label={copy.metaFieldLabels.twitterImage} value={result.twitterImage} />
                <MetaField label={copy.metaFieldLabels.favicon} value={result.favicon} />
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <span className="flex items-center gap-1.5 text-sm">
                    {result.hasCanonical ? (
                      <><CheckCircle2 className="h-3.5 w-3.5 text-success" /> {copy.canonicalPresent}</>
                    ) : (
                      <><XCircle className="h-3.5 w-3.5 text-destructive" /> {copy.canonicalMissing}</>
                    )}
                  </span>
                  <span className="flex items-center gap-1.5 text-sm">
                    {result.hasRobots ? (
                      <><CheckCircle2 className="h-3.5 w-3.5 text-success" /> {copy.robotsPresent}</>
                    ) : (
                      <><XCircle className="h-3.5 w-3.5 text-muted-foreground" /> {copy.robotsMissing}</>
                    )}
                  </span>
                </div>
              </div>
            </Card>
          </div>

          <div className="flex justify-center">
            <Button variant="outline" asChild>
              <Link href="#tool-audit">
                {copy.ctaAudit}
                <ExternalLink className="ml-1.5 h-4 w-4" aria-hidden />
              </Link>
            </Button>
          </div>
        </div>
      )}

      <Card id="tool-audit" variant="strong" className="p-6 scroll-mt-24">
        <div className="space-y-3">
          <h2 className="font-semibold">{copy.auditHeading}</h2>
          <p className="text-sm text-muted-foreground">{copy.auditSubhead}</p>
          <AuditInput key={result?.url} source="tool_page" idSuffix="-meta-preview" initialUrl={result?.url} showLandingExtras={false} />
        </div>
      </Card>
    </>
  )
}
