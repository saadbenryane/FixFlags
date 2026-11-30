import { notFound } from 'next/navigation'
import { AcquisitionPage } from '@/components/marketing/public-site/AcquisitionPage'
import { CAMPAIGNS } from '@/lib/marketing/copy/acquisition'
import { buildIndexableMetadata } from '@/lib/marketing/metadata'

type Props = { params: Promise<{ angle: string }> }

export const dynamicParams = false

export function generateStaticParams() {
  return Object.keys(CAMPAIGNS).map(angle => ({ angle }))
}

async function resolve({ params }: Props) {
  const { angle } = await params
  if (!Object.hasOwn(CAMPAIGNS, angle)) notFound()
  const { destination, title, description, fieldHint } = CAMPAIGNS[angle as keyof typeof CAMPAIGNS]
  return { page: { ...destination, title, description, fieldHint }, path: `/campaign/${angle}` }
}

export async function generateMetadata(props: Props) {
  const { page, path } = await resolve(props)
  return buildIndexableMetadata({ title: `${page.title} | FixFlags`, description: page.description, path, robots: { index: false, follow: true } })
}

export default async function CampaignPage(props: Props) {
  const { page, path } = await resolve(props)
  return <AcquisitionPage page={page} path={path} campaign />
}
