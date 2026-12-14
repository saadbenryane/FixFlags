import { DOCS_UI_COPY } from '@/lib/marketing/copy/docs'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

export default function DocsNotFound() {
  return (
    <div className="mx-auto flex min-h-[28rem] max-w-2xl flex-col items-start justify-center px-5 py-16">
      <p className="font-mono text-xs font-semibold uppercase tracking-label text-muted-foreground">404</p>
      <h1 className="mt-3 font-display text-4xl font-semibold">{DOCS_UI_COPY.missing.title}</h1>
      <p className="mt-4 text-muted-foreground">{DOCS_UI_COPY.missing.description}</p>
      <Button className="mt-7" asChild>
        <Link href="/docs">{DOCS_UI_COPY.missing.action}</Link>
      </Button>
    </div>
  )
}
