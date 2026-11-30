import { notFound } from 'next/navigation'
import { AcquisitionPage } from '@/components/marketing/public-site/AcquisitionPage'
import { PRODUCT_PAGES } from '@/lib/marketing/copy/acquisition'
import { buildIndexableMetadata } from '@/lib/marketing/metadata'

type Props = { params: Promise<{ capability: string }> }

export const dynamicParams = false

export function generateStaticParams() {
  return Object.keys(PRODUCT_PAGES).map(capability => ({ capability }))
}

async function resolve({ params }: Props) {
  const { capability } = await params
  if (!Object.hasOwn(PRODUCT_PAGES, capability)) notFound()
  return { page: PRODUCT_PAGES[capability as keyof typeof PRODUCT_PAGES], path: `/product/${capability}` }
}

export async function generateMetadata(props: Props) {
  const { page, path } = await resolve(props)
  return buildIndexableMetadata({ title: page.searchTitle, description: page.description, path })
}

export default async function Page(props: Props) {
  const { page, path } = await resolve(props)
  return <AcquisitionPage page={page} path={path} />
}
