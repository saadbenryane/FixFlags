import { SITE_URL } from '@/lib/marketing/copy'
import { PublicDirectory } from '@/components/marketing/public-site/AcquisitionPage'
import { PublicPageIntro } from '@/components/marketing/public-site/PublicPage'
import { WebsiteCheckEntry } from '@/components/marketing/public-site/WebsiteCheckEntry'
import { Container } from '@/components/ui/container'
import { Section } from '@/components/ui/section'
import { ACQUISITION_COPY as COPY, SOLUTIONS_INDEX as C, SOLUTIONS } from '@/lib/marketing/copy/acquisition'
import { buildPageMetadata } from '@/lib/marketing/metadata'

export const metadata = buildPageMetadata('solutions', '/solutions')

export default function Page() {
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
      '@context': 'https://schema.org', '@type': 'ItemList', name: C.title,
      itemListElement: SOLUTIONS.map(({ href, title, description }, index) => ({
        '@type': 'ListItem', position: index + 1, name: title, description, url: new URL(href, SITE_URL).href,
      })),
    }).replace(/</g, '\\u003c') }} />
    <PublicPageIntro page="/solutions" label={COPY.solutionsLabel} title={C.title} body={C.description}>
      <WebsiteCheckEntry id="website-check" />
    </PublicPageIntro>
    <Section spacing="overview"><Container variant="marketing"><PublicDirectory items={SOLUTIONS} /></Container></Section>
  </>
}
