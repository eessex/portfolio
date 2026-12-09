import ItemLayout from '@/app/(item-pages)/item-layout'
import {
  type PageHome,
  resolvePageItem
} from '@/app/(item-pages)/resolve-page-item'
import { fetchCachedEventsFirstPage } from '@/lib/events/cached'
import { fetchCachedProjectById } from '@/lib/projects/cached'
import {
  activeHousePublisherId,
  knownSiteKind
} from '@/lib/projects/site-identity'
import type { ProjectClient } from '@/lib/projects/types'
import { fetchCachedReleasesFirstPage } from '@/lib/releases/cached'
import { type ARTISTS_PATH, PagePaths } from '@/lib/schemas'
import type { PageItemClient, PageItemProps } from '@/lib/types'
import { ItemsTable } from '@/ui/items/items-table/items-table'
import { itemUrl } from '@/ui/routes'

type ProjectBasePath = typeof PagePaths.projects | typeof ARTISTS_PATH

/** A project requested at the wrong path redirects to its own. */
export function projectPageHome(
  basePath: ProjectBasePath
): PageHome<PageItemClient> {
  return {
    basePath,
    itemHref: async (item) => {
      const kind = await knownSiteKind()
      // the default project is at /about whatever the kind
      if (kind || (item as ProjectClient).isDefaultProject) {
        return itemUrl(item, kind)
      }
    }
  }
}

export async function ProjectPageContent({
  params,
  basePath
}: PageItemProps & { basePath: ProjectBasePath }) {
  const { slug } = await params
  const { item, isAuthed } = await resolvePageItem<ProjectClient>(
    PagePaths.projects,
    slug,
    fetchCachedProjectById,
    projectPageHome(basePath)
  )

  return <ProjectDetail project={item} isAuthed={isAuthed} />
}

async function ProjectDetail({
  project,
  isAuthed
}: {
  project: ProjectClient
  isAuthed: boolean
}) {
  // an imprint lists what it published
  const { publisherId } = project
  const releasesProjectId = publisherId ? undefined : project.id

  const [releases, events, housePublisherId] = await Promise.all([
    fetchCachedReleasesFirstPage(
      isAuthed,
      releasesProjectId,
      publisherId
    ),
    fetchCachedEventsFirstPage(isAuthed, project.id),
    activeHousePublisherId()
  ])

  return (
    <ItemLayout item={project}>
      <ItemsTable
        itemType={PagePaths.releases}
        initialItems={releases}
        projectId={releasesProjectId}
        searchParams={{ publisherId }}
        // the page title already names an imprint
        hiddenPublisherId={publisherId ?? housePublisherId}
      />
      <ItemsTable
        itemType={PagePaths.events}
        initialItems={events}
        projectId={project.id}
      />
    </ItemLayout>
  )
}
