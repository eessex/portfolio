jest.mock('@/lib/db', () => ({ sql: jest.fn() }))
jest.mock('@/lib/auth/guard', () => ({ isAuthed: jest.fn() }))
jest.mock('@/lib/projects/cached', () => ({
  fetchCachedDefaultProject: jest.fn(),
  fetchCachedProjectsFirstPage: jest.fn()
}))
jest.mock('next/navigation', () => ({ notFound: jest.fn() }))
jest.mock('@/lib/site-settings/cached', () => ({
  fetchCachedSiteSettings: jest.fn()
}))
jest.mock('@/lib/projects/site-identity', () => ({
  siteIdentity: jest.fn().mockResolvedValue({ kind: 'music' })
}))

import { render, screen } from '@testing-library/react'
import { notFound } from 'next/navigation'
import type { ReactElement } from 'react'

import ItemLayout from '@/app/(item-pages)/item-layout'
import AboutPage, { generateMetadata } from '@/app/about/page'
import { isAuthed } from '@/lib/auth/guard'
import { imageFixture } from '@/lib/images/fixtures'
import {
  fetchCachedDefaultProject,
  fetchCachedProjectsFirstPage
} from '@/lib/projects/cached'
import { projectFixtureBand } from '@/lib/projects/fixtures'
import { siteIdentity } from '@/lib/projects/site-identity'
import type { ProjectClient } from '@/lib/projects/types'
import { fetchCachedSiteSettings } from '@/lib/site-settings/cached'
import { ProjectsCarousel } from '@/ui/projects/projects-carousel'

const mockDefault = jest.mocked(fetchCachedDefaultProject)
const mockProjectsFirstPage = jest.mocked(
  fetchCachedProjectsFirstPage
)
const mockIsAuthed = jest.mocked(isAuthed)
const mockSettings = jest.mocked(fetchCachedSiteSettings)

type DefaultProject = NonNullable<
  Awaited<ReturnType<typeof fetchCachedDefaultProject>>
>

const defaultProject: DefaultProject = {
  ...projectFixtureBand,
  isDefaultProject: true,
  embedCodes: undefined
}
const draftDefault: DefaultProject = {
  ...defaultProject,
  isPublished: false
}

/** Mocks `fetchCachedDefaultProject` by its `isAuthed` arg. */
function mockDefaults({
  published,
  any
}: {
  published?: DefaultProject
  any?: DefaultProject
}) {
  mockDefault.mockImplementation(async (isAuthed) =>
    isAuthed ? any : published
  )
}

function componentName(el: ReactElement) {
  return (el.type as { name: string }).name
}

describe('AboutPage', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    jest.mocked(siteIdentity).mockResolvedValue({ kind: 'music' })
    jest.mocked(notFound).mockImplementation(() => {
      throw new Error('notFound')
    })
  })

  it('renders the published default project without reading the session', async () => {
    mockDefaults({ published: defaultProject, any: defaultProject })

    const el = (await AboutPage()) as ReactElement<{
      item: ProjectClient
    }>

    expect(el.type).toBe(ItemLayout)
    expect(el.props.item).toBe(defaultProject)
    expect(mockIsAuthed).not.toHaveBeenCalled()
  })

  it('passes an "About" header with no category or date', async () => {
    mockDefaults({ published: defaultProject })

    const el = (await AboutPage()) as ReactElement<{
      header: ReactElement
    }>
    render(el.props.header)

    expect(
      screen.getByRole('heading', { level: 1 })
    ).toHaveTextContent('About')
    expect(
      screen.queryByText(defaultProject.title)
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.queryByText('Unpublished')).not.toBeInTheDocument()
  })

  it('keeps the draft badge on an unpublished default project', async () => {
    mockDefaults({ any: draftDefault })
    mockIsAuthed.mockResolvedValue(true)

    const el = (await AboutPage()) as ReactElement<{
      header: ReactElement
    }>
    render(el.props.header)

    expect(screen.getByText('Unpublished')).toBeInTheDocument()
  })

  async function renderCarousel() {
    mockDefaults({ published: defaultProject })
    const allProjects = [projectFixtureBand]
    mockProjectsFirstPage.mockResolvedValue({
      res: { allProjects },
      nextCursor: null,
      totalCount: 0
    } as unknown as Awaited<
      ReturnType<typeof fetchCachedProjectsFirstPage>
    >)

    const el = (await AboutPage()) as ReactElement<{
      children: ReactElement<{ children: ReactElement }>
    }>
    const projects = el.props.children.props.children
    const carousel = (await (
      projects.type as () => Promise<ReactElement>
    )()) as ReactElement<Record<string, unknown>>
    return { projects, carousel, allProjects }
  }

  it('lists the other projects in a carousel', async () => {
    const { projects, carousel, allProjects } = await renderCarousel()

    expect(componentName(projects)).toBe('AboutProjects')
    expect(mockProjectsFirstPage).toHaveBeenCalledWith(false, {
      isDefaultExcluded: true
    })
    expect(carousel.type).toBe(ProjectsCarousel)
    expect(carousel.props).toEqual({
      initialProjects: allProjects,
      excludedTypes: undefined,
      siteKind: 'music'
    })
  })

  it("leaves roster artists out of a label site's carousel", async () => {
    jest.mocked(siteIdentity).mockResolvedValueOnce({ kind: 'label' })
    const excludedTypes = ['band', 'solo', 'collaborative']

    const { carousel } = await renderCarousel()

    expect(mockProjectsFirstPage).toHaveBeenCalledWith(false, {
      isDefaultExcluded: true,
      excludedTypes
    })
    expect(carousel.props).toMatchObject({ excludedTypes })
  })

  it('404s, without reading the session, when no default exists', async () => {
    mockDefaults({})

    await expect(AboutPage()).rejects.toThrow('notFound')
    expect(mockIsAuthed).not.toHaveBeenCalled()
  })

  it('renders an unpublished default project for a signed-in admin', async () => {
    mockDefaults({ any: draftDefault })
    mockIsAuthed.mockResolvedValue(true)

    const el = (await AboutPage()) as ReactElement<{
      item: ProjectClient
    }>

    expect(el.type).toBe(ItemLayout)
    expect(el.props.item).toBe(draftDefault)
  })

  it('404s for anonymous visitors while the default is a draft', async () => {
    mockDefaults({ any: draftDefault })
    mockIsAuthed.mockResolvedValue(false)

    await expect(AboutPage()).rejects.toThrow('notFound')
  })
})

describe('generateMetadata', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    mockSettings.mockResolvedValue({
      description: 'Site description'
    } as Awaited<ReturnType<typeof fetchCachedSiteSettings>>)
  })

  it("uses the default project's short description and cover image", async () => {
    mockDefaults({
      published: { ...defaultProject, coverImage: imageFixture }
    })

    const meta = await generateMetadata()

    expect(meta.title).toBe('About')
    expect(meta.description).toBe(defaultProject.shortDescription)
    expect(meta.openGraph.images).toEqual([
      expect.objectContaining({
        url: imageFixture.url,
        alt: imageFixture.alt ?? ''
      })
    ])
  })

  it.each([
    ['landscape', 1.5, { width: 1200, height: 800 }],
    ['portrait', 0.75, { width: 1200, height: 1600 }]
  ])(
    'reports a %s cover image at its true OG size',
    async (_, aspect, size) => {
      mockDefaults({
        published: {
          ...defaultProject,
          coverImage: { ...imageFixture, aspect }
        }
      })

      const meta = await generateMetadata()

      expect(meta.openGraph.images).toEqual([
        expect.objectContaining(size)
      ])
    }
  )

  it('falls back to the site description when the project has none', async () => {
    mockDefaults({
      published: { ...defaultProject, shortDescription: undefined }
    })

    const meta = await generateMetadata()

    expect(meta.description).toBe('Site description')
    expect(meta.openGraph.images).toEqual([])
  })

  it('uses the site settings when no default project exists', async () => {
    mockDefaults({})
    mockSettings.mockResolvedValue({
      description: 'Site description',
      coverImage: imageFixture
    } as Awaited<ReturnType<typeof fetchCachedSiteSettings>>)

    const meta = await generateMetadata()

    expect(meta.description).toBe('Site description')
    expect(meta.openGraph.images).toEqual([
      expect.objectContaining({ url: imageFixture.url })
    ])
  })
})
