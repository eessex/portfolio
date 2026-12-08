import { projectFixtureBand } from '@/lib/projects/fixtures'
import { releaseFixtureAlbum } from '@/lib/releases/fixtures'
import {
  dashboardItemEditUrl,
  dashboardUrl,
  editUrl,
  itemEditUrl,
  itemUrl,
  newUrl,
  pageItemUrl
} from '@/ui/routes'

describe('itemUrl', () => {
  it('links a page item to its slug', () => {
    expect(itemUrl(projectFixtureBand)).toBe(
      `/projects/${projectFixtureBand.slug}`
    )
  })

  it('links the default project to /about', () => {
    expect(
      itemUrl({ ...projectFixtureBand, isDefaultProject: true })
    ).toBe('/about')
  })

  describe('on a label site', () => {
    it('links a roster artist to /artists', () => {
      expect(itemUrl(projectFixtureBand, 'label')).toBe(
        `/artists/${projectFixtureBand.slug}`
      )
    })

    it('links any other project to /projects', () => {
      expect(
        itemUrl({ ...projectFixtureBand, type: 'radioShow' }, 'label')
      ).toBe(`/projects/${projectFixtureBand.slug}`)
    })

    it('links releases and the default project as usual', () => {
      expect(itemUrl(releaseFixtureAlbum, 'label')).toBe(
        `/releases/${releaseFixtureAlbum.slug}`
      )
      expect(
        itemUrl(
          { ...projectFixtureBand, isDefaultProject: true },
          'label'
        )
      ).toBe('/about')
    })
  })

  it('links an artist to /projects on a music site', () => {
    expect(itemUrl(projectFixtureBand, 'music')).toBe(
      `/projects/${projectFixtureBand.slug}`
    )
  })
})

describe('itemEditUrl', () => {
  it('edits a page item at its slug', () => {
    expect(itemEditUrl(projectFixtureBand)).toBe(
      `/projects/${projectFixtureBand.slug}/edit`
    )
  })

  it('edits the default project at /about/edit', () => {
    expect(
      itemEditUrl({ ...projectFixtureBand, isDefaultProject: true })
    ).toBe('/about/edit')
  })
})

describe('page and dashboard urls', () => {
  it('builds page item, list and create urls', () => {
    expect(pageItemUrl('events', 'show')).toBe('/events/show')
    expect(editUrl(pageItemUrl('events', 'show'))).toBe(
      '/events/show/edit'
    )
    expect(newUrl('/releases')).toBe('/releases/new')
  })

  it('snake-cases dashboard item types', () => {
    expect(dashboardUrl('embedCodes')).toBe('/dashboard/embed_codes')
    expect(newUrl(dashboardUrl('venues'))).toBe(
      '/dashboard/venues/new'
    )
    expect(dashboardItemEditUrl('embedCodes', 'id-1')).toBe(
      '/dashboard/embed_codes/id-1/edit'
    )
  })
})
