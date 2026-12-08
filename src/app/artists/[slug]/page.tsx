import { Suspense } from 'react'

import {
  generateItemMetadata,
  generateItemStaticParams,
  placeholderStaticParamSlug
} from '@/app/(item-pages)/item-layout'
import {
  ProjectPageContent,
  projectPageHome
} from '@/app/(item-pages)/projects/project-page'
import { fetchCachedProjectById } from '@/lib/projects/cached'
import { fetchProjectsRaw } from '@/lib/projects/data'
import { artistProjectTypes } from '@/lib/projects/project-types'
import { siteIdentity } from '@/lib/projects/site-identity'
import { ARTISTS_PATH, PagePaths } from '@/lib/schemas'
import type { PageItemProps } from '@/lib/types'
import { Loading } from '@/ui/loading'

export async function generateMetadata({ params }: PageItemProps) {
  return generateItemMetadata(
    params,
    PagePaths.projects,
    fetchCachedProjectById,
    projectPageHome(ARTISTS_PATH)
  )
}

export async function generateStaticParams() {
  // only a label has a roster; elsewhere this only redirects
  if ((await siteIdentity()).kind !== 'label') {
    return [{ slug: placeholderStaticParamSlug }]
  }
  return generateItemStaticParams(() =>
    fetchProjectsRaw(false, undefined, undefined, {
      isDefaultExcluded: true,
      types: artistProjectTypes
    })
  )
}

/** A label site's roster artist; edited at `/projects/{slug}/edit`. */
export default function ArtistPage({ params }: PageItemProps) {
  // the slug is read inside the boundary, so links can preload it
  return (
    <Suspense fallback={<Loading />}>
      <ProjectPageContent params={params} basePath={ARTISTS_PATH} />
    </Suspense>
  )
}
