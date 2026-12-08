import {
  generateItemMetadata,
  generateItemStaticParams
} from '@/app/(item-pages)/item-layout'
import {
  ProjectPageContent,
  projectPageHome
} from '@/app/(item-pages)/projects/project-page'
import { fetchCachedProjectById } from '@/lib/projects/cached'
import { fetchProjectsRaw } from '@/lib/projects/data'
import { siteIdentity } from '@/lib/projects/site-identity'
import { aboutExcludedProjectTypes } from '@/lib/projects/site-profile'
import { PagePaths } from '@/lib/schemas'
import type { PageItemProps } from '@/lib/types'

export async function generateMetadata({ params }: PageItemProps) {
  return generateItemMetadata(
    params,
    PagePaths.projects,
    fetchCachedProjectById,
    projectPageHome(PagePaths.projects)
  )
}

export async function generateStaticParams() {
  const { kind } = await siteIdentity()
  // the default project and a label's roster only redirect from here
  return generateItemStaticParams(() =>
    fetchProjectsRaw(false, undefined, undefined, {
      isDefaultExcluded: true,
      excludedTypes: aboutExcludedProjectTypes(kind)
    })
  )
}

export default async function ProjectPage({ params }: PageItemProps) {
  return ProjectPageContent({ params, basePath: PagePaths.projects })
}
