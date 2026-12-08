import { Suspense } from 'react'

import ItemLayout, {
  generateItemMetadata,
  generateItemStaticParams
} from '@/app/(item-pages)/item-layout'
import { resolvePageItem } from '@/app/(item-pages)/resolve-page-item'
import { fetchCachedReleaseById } from '@/lib/releases/cached'
import { fetchReleasesRaw } from '@/lib/releases/data'
import { PagePaths } from '@/lib/schemas'
import type { PageItemProps } from '@/lib/types'
import { Loading } from '@/ui/loading'

export async function generateMetadata({ params }: PageItemProps) {
  return generateItemMetadata(
    params,
    PagePaths.releases,
    fetchCachedReleaseById
  )
}

export async function generateStaticParams() {
  return generateItemStaticParams(fetchReleasesRaw)
}

export default function ReleasePage({ params }: PageItemProps) {
  // the slug is read inside the boundary, so links can preload it
  return (
    <Suspense fallback={<Loading />}>
      <ReleasePageContent params={params} />
    </Suspense>
  )
}

async function ReleasePageContent({ params }: PageItemProps) {
  const { slug } = await params
  const { item } = await resolvePageItem(
    PagePaths.releases,
    slug,
    fetchCachedReleaseById
  )

  return <ItemLayout item={item} />
}
