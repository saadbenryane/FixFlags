import Link from 'next/link'
import { PublicPageIntro } from '@/components/marketing/public-site/PublicPage'
import { WebsiteCheckEntry } from '@/components/marketing/public-site/WebsiteCheckEntry'
import { FREE_TOOLS_PAGE as C } from '@/lib/marketing/copy/free-tools'
import { buildPageMetadata } from '@/lib/marketing/metadata'

export const metadata = buildPageMetadata('websiteChecker', '/new')

export default function WebsiteCheckerPage() {
  return <PublicPageIntro page="/new" label={C.label} title={C.websiteChecker.title} body={C.websiteChecker.body}>
    <WebsiteCheckEntry id="website-check" />
    <div className="mt-5 flex flex-wrap gap-x-6">
      <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/coverage">{C.websiteChecker.scope}</Link>
      <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/security">{C.websiteChecker.privacy}</Link>
    </div>
  </PublicPageIntro>
}
