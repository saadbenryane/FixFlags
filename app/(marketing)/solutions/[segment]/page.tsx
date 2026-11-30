import { notFound } from 'next/navigation'
import { AcquisitionPage } from '@/components/marketing/public-site/AcquisitionPage'
import { SOLUTION_PAGES } from '@/lib/marketing/copy/acquisition'
import { buildIndexableMetadata } from '@/lib/marketing/metadata'

type Props = { params: Promise<{ segment: string }> }

export const dynamicParams = false

export function generateStaticParams() {
  return Object.keys(SOLUTION_PAGES).map(segment => ({ segment }))
}

async function resolve({ params }: Props) {
  const { segment } = await params
  if (!Object.hasOwn(SOLUTION_PAGES, segment)) notFound()
  return { page: SOLUTION_PAGES[segment as keyof typeof SOLUTION_PAGES], path: `/solutions/${segment}` }
}

export async function generateMetadata(props: Props) {
  const { page, path } = await resolve(props)
  return buildIndexableMetadata({ title: page.searchTitle, description: page.description, path })
}

export default async function Page(props: Props) {
  const { page, path } = await resolve(props)
  return <AcquisitionPage page={page} path={path} />
}
