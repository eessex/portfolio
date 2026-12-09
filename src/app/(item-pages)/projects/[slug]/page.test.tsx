jest.mock('@/lib/db', () => ({ sql: jest.fn() }))
jest.mock('@/lib/auth/guard', () => ({ isAuthed: jest.fn() }))
jest.mock('@/lib/slug/data', () => ({ resolveSlug: jest.fn() }))
jest.mock('@/lib/projects/cached', () => ({
  fetchCachedProjectById: jest.fn()
}))
jest.mock('@/lib/events/cached', () => ({
  fetchCachedEventsFirstPage: jest.fn()
}))
jest.mock('@/lib/releases/cached', () => ({
  fetchCachedReleasesFirstPage: jest.fn()
}))
jest.mock('@/lib/projects/site-identity', () => ({
  siteIdentity: jest.fn(),
  knownSiteKind: jest.fn(),
  activeHousePublisherId: jest.fn()
}))
jest.mock('@/lib/projects/data', () => ({
  fetchProjectsRaw: jest.fn()
}))
jest.mock('@/app/(item-pages)/item-layout', () => ({
  ...jest.requireActual('@/app/(item-pages)/item-layout'),
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children
}))
jest.mock('@/ui/items/items-table/items-table', () => ({
  ItemsTable: jest.fn(() => null)
}))
jest.mock('next/navigation', () => ({
  redirect: jest.fn((url: string) => {
    throw new Error(`redirect:${url}`)
  })
}))

import { render } from '@testing-library/react'

import ProjectPage, {
  generateStaticParams as generateProjectParams
} from '@/app/(item-pages)/projects/[slug]/page'
import ArtistPage, {
  generateMetadata as generateArtistMetadata,
  generateStaticParams as generateArtistParams
} from '@/app/artists/[slug]/page'
import { isAuthed } from '@/lib/auth/guard'
import { fetchCachedEventsFirstPage } from '@/lib/events/cached'
import { fetchCachedProjectById } from '@/lib/projects/cached'
import { fetchProjectsRaw } from '@/lib/projects/data'
import { projectFixtureBand } from '@/lib/projects/fixtures'
import {
  activeHousePublisherId,
  knownSiteKind,
  siteIdentity
} from '@/lib/projects/site-identity'
import {
  publisherFixtureAlpha,
  publisherFixtureBeta
} from '@/lib/publishers/fixtures'
import { fetchCachedReleasesFirstPage } from '@/lib/releases/cached'
import { resolveSlug } from '@/lib/slug/data'
import { ItemsTable } from '@/ui/items/items-table/items-table'

const mockResolveSlug = jest.mocked(resolveSlug)
const mockFetchById = jest.mocked(fetchCachedProjectById)
const mockIsAuthed = jest.mocked(isAuthed)
const mockSiteIdentity = jest.mocked(siteIdentity)
const mockKnownSiteKind = jest.mocked(knownSiteKind)
const mockFetchProjectsRaw = jest.mocked(fetchProjectsRaw)

const params = Promise.resolve({ slug: projectFixtureBand.slug })
const project = { ...projectFixtureBand, embedCodes: undefined }
const defaultProject = { ...project, isDefaultProject: true }

/** Runs the content inside a page's loading boundary. */
async function pageContent(
  Page: typeof ProjectPage | typeof ArtistPage
) {
  const { type: Content, props } = Page({ params }).props.children
  return Content(props)
}

beforeEach(() => {
  jest.clearAllMocks()
  mockSiteIdentity.mockResolvedValue({ kind: 'music' })
  mockKnownSiteKind.mockResolvedValue('music')
  mockResolveSlug.mockResolvedValue({
    id: projectFixtureBand.id,
    slug: projectFixtureBand.slug,
    isRedirect: false
  })
})

describe('ProjectPage', () => {
  it('redirects the default project to /about', async () => {
    mockFetchById.mockResolvedValue(defaultProject)

    await expect(pageContent(ProjectPage)).rejects.toThrow(
      'redirect:/about'
    )
  })

  it('redirects an unpublished default project for an authed visitor', async () => {
    mockFetchById
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({
        ...defaultProject,
        isPublished: false
      })
    mockIsAuthed.mockResolvedValue(true)

    await expect(pageContent(ProjectPage)).rejects.toThrow(
      'redirect:/about'
    )
  })

  it('renders any other project', async () => {
    mockFetchById.mockResolvedValue(project)

    await expect(pageContent(ProjectPage)).resolves.toBeTruthy()
  })

  describe('unpublished projects', () => {
    // mirrors the real query: drafts only when unpublished rows are included
    function mockDraft(draft: typeof project) {
      mockFetchById.mockImplementation(
        async (_id, isIncludingUnpublished) =>
          isIncludingUnpublished ? draft : undefined
      )
    }

    const draft = { ...project, isPublished: false }

    it('redirects a logged-out visitor to /projects', async () => {
      mockDraft(draft)
      mockIsAuthed.mockResolvedValue(false)

      await expect(pageContent(ProjectPage)).rejects.toThrow(
        'redirect:/projects'
      )
    })

    it('redirects a logged-out visitor away from an unpublished default project without revealing /about', async () => {
      mockDraft({ ...defaultProject, isPublished: false })
      mockIsAuthed.mockResolvedValue(false)

      await expect(pageContent(ProjectPage)).rejects.toThrow(
        'redirect:/projects'
      )
    })

    it('renders the draft for an authed visitor', async () => {
      mockDraft(draft)
      mockIsAuthed.mockResolvedValue(true)

      await expect(pageContent(ProjectPage)).resolves.toBeTruthy()
      expect(mockFetchById).toHaveBeenLastCalledWith(draft.id, true)
    })
  })
})

describe('project releases', () => {
  beforeEach(() => {
    jest
      .mocked(activeHousePublisherId)
      .mockResolvedValue(publisherFixtureBeta.id)
  })

  /** Renders the page's tables and returns each one's props. */
  async function tables() {
    const { type: ProjectDetail, props } =
      await pageContent(ProjectPage)
    render(await ProjectDetail(props))
    return (ItemsTable as jest.Mock).mock.calls.map(
      ([table]) => table
    )
  }

  it('lists an imprint’s releases by publisher and its events by project', async () => {
    const imprint = {
      ...project,
      type: 'recordLabel' as const,
      publisherId: publisherFixtureAlpha.id
    }
    mockFetchById.mockResolvedValue(imprint)

    const [releases, events] = await tables()

    expect(fetchCachedReleasesFirstPage).toHaveBeenCalledWith(
      false,
      undefined,
      imprint.publisherId
    )
    expect(releases).toMatchObject({
      itemType: 'releases',
      projectId: undefined,
      searchParams: { publisherId: imprint.publisherId },
      // its own name, not the house publisher's
      hiddenPublisherId: imprint.publisherId
    })
    expect(fetchCachedEventsFirstPage).toHaveBeenCalledWith(
      false,
      imprint.id
    )
    expect(events).toMatchObject({
      itemType: 'events',
      projectId: imprint.id
    })
  })

  it.each(['recordLabel', 'band'] as const)(
    'lists a %s without a publisher by project',
    async (type) => {
      mockFetchById.mockResolvedValue({ ...project, type })

      const [releases] = await tables()

      expect(fetchCachedReleasesFirstPage).toHaveBeenCalledWith(
        false,
        project.id,
        undefined
      )
      expect(releases).toMatchObject({
        projectId: project.id,
        searchParams: { publisherId: undefined },
        hiddenPublisherId: publisherFixtureBeta.id
      })
    }
  )
})

describe('artist and project addresses', () => {
  const show = { ...project, type: 'radioShow' as const }
  const artistUrl = `redirect:/artists/${project.slug}`
  const projectUrl = `redirect:/projects/${project.slug}`

  describe('on a label site', () => {
    beforeEach(() => {
      mockSiteIdentity.mockResolvedValue({ kind: 'label' })
      mockKnownSiteKind.mockResolvedValue('label')
    })

    it('shows a roster artist at /artists only', async () => {
      mockFetchById.mockResolvedValue(project)

      await expect(pageContent(ArtistPage)).resolves.toBeTruthy()
      await expect(pageContent(ProjectPage)).rejects.toThrow(
        artistUrl
      )
    })

    it('shows any other project at /projects only', async () => {
      mockFetchById.mockResolvedValue(show)

      await expect(pageContent(ProjectPage)).resolves.toBeTruthy()
      await expect(pageContent(ArtistPage)).rejects.toThrow(
        projectUrl
      )
    })

    it('sends an old slug to the artist’s page in one redirect', async () => {
      mockResolveSlug.mockResolvedValue({
        id: project.id,
        slug: 'renamed',
        isRedirect: true
      })
      mockFetchById.mockResolvedValue({ ...project, slug: 'renamed' })

      await expect(pageContent(ArtistPage)).rejects.toThrow(
        'redirect:/artists/renamed'
      )
      await expect(pageContent(ProjectPage)).rejects.toThrow(
        'redirect:/artists/renamed'
      )
    })

    it('stays put, without redirecting, when the site kind can’t be read', async () => {
      mockFetchById.mockResolvedValue(project)
      mockSiteIdentity.mockResolvedValue({
        kind: 'music',
        isFallback: true
      })
      mockKnownSiteKind.mockResolvedValue(undefined)

      await expect(pageContent(ArtistPage)).resolves.toBeTruthy()
      await expect(pageContent(ProjectPage)).resolves.toBeTruthy()

      mockFetchById.mockResolvedValue(defaultProject)
      await expect(pageContent(ArtistPage)).rejects.toThrow(
        'redirect:/about'
      )
    })

    it('titles the page as an artist', async () => {
      mockFetchById.mockResolvedValue(project)

      const { title } = await generateArtistMetadata({ params })

      expect(String(title).trim()).toBe(`Artist | ${project.title}`)
    })

    it('prerenders each project at its own address', async () => {
      mockFetchProjectsRaw.mockResolvedValue({
        res: { allProjects: [project] },
        nextCursor: null,
        totalCount: 1
      })
      const artistTypes = ['band', 'solo', 'collaborative']

      await expect(generateArtistParams()).resolves.toEqual([
        { slug: project.slug }
      ])
      expect(mockFetchProjectsRaw.mock.lastCall?.[3]).toEqual({
        isDefaultExcluded: true,
        types: artistTypes
      })

      await generateProjectParams()
      expect(mockFetchProjectsRaw.mock.lastCall?.[3]).toEqual({
        isDefaultExcluded: true,
        excludedTypes: artistTypes
      })
    })
  })

  describe('on a music site', () => {
    it('shows every project at /projects', async () => {
      mockFetchById.mockResolvedValue(project)

      await expect(pageContent(ProjectPage)).resolves.toBeTruthy()
      await expect(pageContent(ArtistPage)).rejects.toThrow(
        projectUrl
      )
    })

    it('prerenders no artists', async () => {
      await expect(generateArtistParams()).resolves.toEqual([
        { slug: '__placeholder__' }
      ])
      expect(mockFetchProjectsRaw).not.toHaveBeenCalled()
    })
  })
})
