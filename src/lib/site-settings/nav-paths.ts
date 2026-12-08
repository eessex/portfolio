import type { SiteKind } from '@/lib/projects/site-profile'
import { ABOUT_PATH, ARTISTS_PATH, PagePaths } from '@/lib/schemas'

/** The menubar's possible items, in default order. */
export const navPaths = [
  PagePaths.events,
  PagePaths.releases,
  PagePaths.projects,
  ARTISTS_PATH,
  ABOUT_PATH
] as const
export type NavPath = (typeof navPaths)[number]

export const MAX_NAV_LABEL_LENGTH = 30

export interface NavItemSetting {
  path: NavPath
  /** blank shows the default, e.g. "Events" */
  label?: string
}

/** The menu of a site that never saved one. */
export const DEFAULT_NAV_ITEMS: NavItemSetting[] = [
  { path: PagePaths.events },
  { path: PagePaths.releases },
  { path: ABOUT_PATH }
]

/** The items a site of this kind offers, in default order */
export function siteNavPaths(kind: SiteKind): NavPath[] {
  // only a label has a roster
  return navPaths.filter(
    (path) => path !== ARTISTS_PATH || kind === 'label'
  )
}

/**
 * A saved menu as this kind of site shows it: off a label site, a
 * saved `artists` item becomes `projects`, where its artists list.
 */
export function siteNavItems(
  kind: SiteKind,
  settings: NavItemSetting[] = DEFAULT_NAV_ITEMS
): NavItemSetting[] {
  if (kind === 'label') return settings
  const items = settings.map((item) =>
    item.path === ARTISTS_PATH
      ? { ...item, path: PagePaths.projects }
      : item
  )
  // a menu saved with both keeps the first
  return items.filter(
    (item, i) =>
      items.findIndex(({ path }) => path === item.path) === i
  )
}
