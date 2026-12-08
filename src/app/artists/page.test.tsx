import ProjectsPage from '@/app/(item-pages)/projects/page'
import ArtistsPage from '@/app/artists/page'
import {
  knownSiteKind,
  siteIdentity
} from '@/lib/projects/site-identity'

jest.mock('@/lib/projects/site-identity', () => ({
  knownSiteKind: jest.fn(),
  siteIdentity: jest.fn()
}))
jest.mock('@/lib/projects/cached', () => ({
  fetchCachedProjectsFirstPage: jest.fn()
}))
jest.mock('next/navigation', () => ({
  redirect: jest.fn((url: string) => {
    throw new Error(`redirect:${url}`)
  })
}))

const mockKnownSiteKind = jest.mocked(knownSiteKind)
const mockSiteIdentity = jest.mocked(siteIdentity)

describe('/artists', () => {
  it('redirects to /projects outside a label site', async () => {
    mockKnownSiteKind.mockResolvedValueOnce('music')

    await expect(ArtistsPage()).rejects.toThrow('redirect:/projects')
  })

  it('renders on a label site', async () => {
    mockKnownSiteKind.mockResolvedValueOnce('label')

    await expect(ArtistsPage()).resolves.toBeTruthy()
  })
})

it('renders /artists when the site kind can’t be read', async () => {
  mockKnownSiteKind.mockResolvedValueOnce(undefined)

  await expect(ArtistsPage()).resolves.toBeTruthy()
})

describe('/projects', () => {
  async function renderList(kind: 'label' | 'music') {
    const { fetchCachedProjectsFirstPage } = jest.requireMock(
      '@/lib/projects/cached'
    )
    fetchCachedProjectsFirstPage.mockResolvedValueOnce({
      res: { allProjects: [] },
      nextCursor: null,
      totalCount: 0
    })
    mockSiteIdentity.mockResolvedValueOnce({ kind })

    const table = await ProjectsPage().props.children.type()
    return { fetchCachedProjectsFirstPage, table }
  }

  it('lists every project outside a label site', async () => {
    const { fetchCachedProjectsFirstPage, table } =
      await renderList('music')

    expect(fetchCachedProjectsFirstPage).toHaveBeenCalledWith(false, {
      isDefaultExcluded: true
    })
    expect(table.props.searchParams).toEqual({
      isDefaultExcluded: true
    })
  })

  it('leaves the roster to /artists on a label site', async () => {
    const { fetchCachedProjectsFirstPage, table } =
      await renderList('label')

    expect(fetchCachedProjectsFirstPage).toHaveBeenCalledWith(false, {
      isDefaultExcluded: true,
      excludedTypes: ['band', 'solo', 'collaborative']
    })
    expect(table.props.searchParams).toEqual({
      isDefaultExcluded: true,
      excludedTypes: 'band,solo,collaborative'
    })
  })
})

describe('the roster list', () => {
  it('fetches artist types by name, and forwards the same to the API', async () => {
    const { fetchCachedProjectsFirstPage } = jest.requireMock(
      '@/lib/projects/cached'
    )
    fetchCachedProjectsFirstPage.mockResolvedValueOnce({
      res: { allProjects: [] },
      nextCursor: null,
      totalCount: 0
    })
    mockKnownSiteKind.mockResolvedValueOnce('label')

    const page = await ArtistsPage()
    const list = page.props.children
    const table = await list.type()

    expect(fetchCachedProjectsFirstPage).toHaveBeenCalledWith(false, {
      isDefaultExcluded: true,
      types: ['band', 'solo', 'collaborative'],
      orderBy: 'name'
    })
    expect(table.props.siteKind).toBe('label')
    expect(table.props.searchParams).toEqual({
      isDefaultExcluded: true,
      types: 'band,solo,collaborative',
      orderBy: 'name'
    })
  })
})
