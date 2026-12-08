import { isCreatable } from '@/lib/creatable'
import { fetchCachedEventsFirstPage } from '@/lib/events/cached'
import {
  fetchCachedDefaultProject,
  fetchCachedProjectsFirstPage
} from '@/lib/projects/cached'
import { artistProjectTypes } from '@/lib/projects/schemas'
import {
  aboutExcludedProjectTypes,
  type SiteKind
} from '@/lib/projects/site-profile'
import { fetchCachedReleasesFirstPage } from '@/lib/releases/cached'
import type { NavItemStatus, NavPath } from '@/ui/nav/nav-items'

// isAuthed is a cache key and filter here, not a session read
const hasContent: Record<
  NavPath,
  (isAuthed: boolean, kind: SiteKind) => Promise<boolean>
> = {
  events: async (isAuthed) =>
    (await fetchCachedEventsFirstPage(isAuthed)).totalCount > 0,
  releases: async (isAuthed) =>
    (await fetchCachedReleasesFirstPage(isAuthed)).totalCount > 0,
  // the default project is About's, and a label's roster is Artists'
  projects: async (isAuthed, kind) => {
    const excludedTypes = aboutExcludedProjectTypes(kind)
    return (
      (
        await fetchCachedProjectsFirstPage(isAuthed, {
          isDefaultExcluded: true,
          ...(excludedTypes && { excludedTypes })
        })
      ).totalCount > 0
    )
  },
  // a label's roster; the default project is the label itself
  artists: async (isAuthed) =>
    (
      await fetchCachedProjectsFirstPage(isAuthed, {
        isDefaultExcluded: true,
        types: artistProjectTypes
      })
    ).totalCount > 0,
  about: async (isAuthed) =>
    !!(await fetchCachedDefaultProject(isAuthed))
}

/** Undefined: left out of the menu, even for admins */
export async function fetchNavItemStatus(
  navPath: NavPath,
  kind: SiteKind
): Promise<NavItemStatus | undefined> {
  try {
    if (await hasContent[navPath](false, kind)) return 'published'
    if (await hasContent[navPath](true, kind)) return 'drafts'
  } catch (error) {
    // admin-only, not a public link to a possibly empty page; caught
    // since a throw takes down every page
    console.error(`Failed to check nav item ${navPath}:`, error)
    return 'empty'
  }
  // an empty section is left out while its create form can't succeed
  return (await isCreatable(navPath)) ? 'empty' : undefined
}
