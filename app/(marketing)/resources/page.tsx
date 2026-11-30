import { PublicDirectory } from '@/components/marketing/public-site/AcquisitionPage'
import { PublicPageIntro } from '@/components/marketing/public-site/PublicPage'
import { WebsiteCheckEntry } from '@/components/marketing/public-site/WebsiteCheckEntry'
import { Container } from '@/components/ui/container'
import { Section } from '@/components/ui/section'
import { ACQUISITION_COPY as COPY, RESOURCES_INDEX as C } from '@/lib/marketing/copy/acquisition'
import { buildPageMetadata } from '@/lib/marketing/metadata'

export const metadata = buildPageMetadata('resources', '/resources')

export default function Page() {
  return <>
    <PublicPageIntro page="/resources" label={COPY.resourcesLabel} title={C.title} body={C.description}>
      <WebsiteCheckEntry id="website-check" />
    </PublicPageIntro>
    <Section spacing="overview"><Container variant="marketing"><PublicDirectory items={C.links} /></Container></Section>
  </>
}
