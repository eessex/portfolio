import {
  DEFAULT_NAV_ITEMS,
  siteNavItems,
  siteNavPaths
} from '@/lib/site-settings/nav-paths'

describe('siteNavPaths', () => {
  it('offers Projects on artist sites', () => {
    expect(siteNavPaths('music')).toEqual([
      'events',
      'releases',
      'projects',
      'about'
    ])
  })

  it('offers Artists as well on label sites', () => {
    expect(siteNavPaths('label')).toEqual([
      'events',
      'releases',
      'projects',
      'artists',
      'about'
    ])
  })
})

describe('siteNavItems', () => {
  it('keeps the default menu when none is saved', () => {
    expect(siteNavItems('label')).toEqual(DEFAULT_NAV_ITEMS)
  })

  it('keeps projects and artists apart on a label site', () => {
    const saved = [
      { path: 'artists', label: 'Roster' },
      { path: 'projects' }
    ] as const

    expect(siteNavItems('label', [...saved])).toEqual(saved)
  })

  it('shows a saved artists item as projects on an artist site', () => {
    expect(siteNavItems('music', [{ path: 'artists' }])).toEqual([
      { path: 'projects' }
    ])
  })

  it('keeps the first of a saved pair on an artist site', () => {
    expect(
      siteNavItems('music', [
        { path: 'artists' },
        { path: 'events' },
        { path: 'projects' }
      ])
    ).toEqual([{ path: 'projects' }, { path: 'events' }])
  })
})
