import {
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react'

import ItemLayout, {
  generateItemMetadata
} from '@/app/(item-pages)/item-layout'
import { isAuthed } from '@/lib/auth/guard'
import { embedCodeFixture } from '@/lib/embed-codes/fixtures'
import {
  eventFixturePast,
  eventFixtureUpcoming
} from '@/lib/events/fixtures'
import { imageFixture } from '@/lib/images/fixtures'
import { projectFixtureBand } from '@/lib/projects/fixtures'
import { siteIdentity } from '@/lib/projects/site-identity'
import { releaseFixtureAlbum } from '@/lib/releases/fixtures'
import { PagePaths } from '@/lib/schemas'
import { resolveSlug } from '@/lib/slug/data'

jest.mock('@/lib/slug/data', () => ({
  resolveSlug: jest.fn()
}))
jest.mock('@/lib/auth/guard', () => ({ isAuthed: jest.fn() }))
jest.mock('@/lib/projects/site-identity', () => ({
  siteIdentity: jest.fn().mockResolvedValue({ kind: 'music' })
}))
// async server component; covered in admin-header.test.tsx
jest.mock('@/app/(item-pages)/admin-header', () => ({
  EditItemHeader: () => null
}))
jest.mock('next/navigation', () => ({
  redirect: jest.fn((url: string) => {
    throw new Error(`redirect:${url}`)
  })
}))

const mockResolveSlug = jest.mocked(resolveSlug)
const mockIsAuthed = jest.mocked(isAuthed)
const mockSiteIdentity = jest.mocked(siteIdentity)

describe('generateItemMetadata', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('uses shortDescription as the meta description for releases', async () => {
    mockResolveSlug.mockResolvedValue({
      id: releaseFixtureAlbum.id,
      slug: releaseFixtureAlbum.slug,
      isRedirect: false
    })
    const fetchById = jest.fn().mockResolvedValue(releaseFixtureAlbum)

    const meta = await generateItemMetadata(
      Promise.resolve({ slug: releaseFixtureAlbum.slug }),
      PagePaths.releases,
      fetchById
    )

    expect(meta.description).toBe(
      releaseFixtureAlbum.shortDescription
    )
  })

  it('uses shortDescription as the meta description for projects', async () => {
    mockResolveSlug.mockResolvedValue({
      id: projectFixtureBand.id,
      slug: projectFixtureBand.slug,
      isRedirect: false
    })
    const fetchById = jest.fn().mockResolvedValue(projectFixtureBand)

    const meta = await generateItemMetadata(
      Promise.resolve({ slug: projectFixtureBand.slug }),
      PagePaths.projects,
      fetchById
    )

    expect(meta.description).toBe(projectFixtureBand.shortDescription)
  })

  it('redirects a historical slug to the current slug', async () => {
    mockResolveSlug.mockResolvedValue({
      id: projectFixtureBand.id,
      slug: projectFixtureBand.slug,
      isRedirect: true
    })
    const fetchById = jest.fn().mockResolvedValue(projectFixtureBand)

    await expect(
      generateItemMetadata(
        Promise.resolve({ slug: 'old-slug' }),
        PagePaths.projects,
        fetchById
      )
    ).rejects.toThrow(`redirect:/projects/${projectFixtureBand.slug}`)
  })

  it('redirects a missing slug to the index, like the page', async () => {
    mockResolveSlug.mockResolvedValue(null)

    await expect(
      generateItemMetadata(
        Promise.resolve({ slug: 'missing' }),
        PagePaths.releases,
        jest.fn()
      )
    ).rejects.toThrow('redirect:/releases')
  })

  describe('unpublished items', () => {
    const draft = { ...releaseFixtureAlbum, isPublished: false }
    // mirrors the real query: drafts only when unpublished rows are included
    const fetchById = jest.fn(
      async (_id: string, isIncludingUnpublished: boolean) =>
        isIncludingUnpublished ? draft : undefined
    )

    beforeEach(() => {
      mockResolveSlug.mockResolvedValue({
        id: draft.id,
        slug: draft.slug,
        isRedirect: false
      })
    })

    it('resolves no draft metadata for a logged-out visitor', async () => {
      mockIsAuthed.mockResolvedValue(false)

      await expect(
        generateItemMetadata(
          Promise.resolve({ slug: draft.slug }),
          PagePaths.releases,
          fetchById
        )
      ).rejects.toThrow('redirect:/releases')
    })

    it('resolves the draft metadata for an authed visitor', async () => {
      mockIsAuthed.mockResolvedValue(true)

      const meta = await generateItemMetadata(
        Promise.resolve({ slug: draft.slug }),
        PagePaths.releases,
        fetchById
      )

      expect(meta.description).toBe(draft.shortDescription)
    })
  })

  it('prefers shortDescription over the generated event description', async () => {
    mockResolveSlug.mockResolvedValue({
      id: eventFixturePast.id,
      slug: eventFixturePast.slug,
      isRedirect: false
    })
    const fetchById = jest.fn().mockResolvedValue(eventFixturePast)

    const meta = await generateItemMetadata(
      Promise.resolve({ slug: eventFixturePast.slug }),
      PagePaths.events,
      fetchById
    )

    expect(meta.description).toBe(eventFixturePast.shortDescription)
  })

  it('falls back to the generated event description when shortDescription is absent', async () => {
    mockResolveSlug.mockResolvedValue({
      id: eventFixtureUpcoming.id,
      slug: eventFixtureUpcoming.slug,
      isRedirect: false
    })
    const fetchById = jest
      .fn()
      .mockResolvedValue(eventFixtureUpcoming)

    const meta = await generateItemMetadata(
      Promise.resolve({ slug: eventFixtureUpcoming.slug }),
      PagePaths.events,
      fetchById
    )

    expect(eventFixtureUpcoming.shortDescription).toBeUndefined()
    expect(meta.description).toContain('Live event at')
  })

  it.each([
    ['landscape', 1.5, { width: 1200, height: 800 }],
    ['portrait', 0.75, { width: 1200, height: 1600 }]
  ])(
    'reports a %s cover image at its true OG size',
    async (_, aspect, size) => {
      const item = {
        ...projectFixtureBand,
        coverImage: { ...imageFixture, aspect }
      }
      mockResolveSlug.mockResolvedValue({
        id: item.id,
        slug: item.slug,
        isRedirect: false
      })

      const meta = await generateItemMetadata(
        Promise.resolve({ slug: item.slug }),
        PagePaths.projects,
        jest.fn().mockResolvedValue(item)
      )

      expect(meta.openGraph?.images).toEqual([
        expect.objectContaining({ url: imageFixture.url, ...size })
      ])
    }
  )

  it('leaves the description undefined for releases without shortDescription', async () => {
    const releaseWithoutShortDescription = {
      ...releaseFixtureAlbum,
      shortDescription: undefined
    }
    mockResolveSlug.mockResolvedValue({
      id: releaseWithoutShortDescription.id,
      slug: releaseWithoutShortDescription.slug,
      isRedirect: false
    })
    const fetchById = jest
      .fn()
      .mockResolvedValue(releaseWithoutShortDescription)

    const meta = await generateItemMetadata(
      Promise.resolve({ slug: releaseWithoutShortDescription.slug }),
      PagePaths.releases,
      fetchById
    )

    expect(meta.description).toBeUndefined()
  })
})

describe('ItemLayout header', () => {
  async function renderLayout(
    item: Parameters<typeof ItemLayout>[0]['item']
  ) {
    render(await ItemLayout({ item }))
  }

  it('shows the category, title and date for a project', async () => {
    await renderLayout(projectFixtureBand)

    expect(
      screen.getByRole('heading', { level: 1 })
    ).toHaveTextContent(projectFixtureBand.title)
    expect(
      screen.getByRole('link', { name: /band/i })
    ).toHaveAttribute('href', '/projects')
    expect(screen.getByText(/2025/)).toBeInTheDocument()
  })

  describe('on a label site', () => {
    beforeEach(() => {
      mockSiteIdentity.mockResolvedValueOnce({ kind: 'label' })
    })

    it("links a roster project's category to /artists", async () => {
      await renderLayout(projectFixtureBand)

      expect(
        screen.getByRole('link', { name: /band/i })
      ).toHaveAttribute('href', '/artists')
    })

    it('shows no date for a roster project', async () => {
      await renderLayout(projectFixtureBand)

      expect(document.querySelector('time')).toBeNull()
      expect(screen.queryByText(/present/)).not.toBeInTheDocument()
    })

    it("links a release's roster project as its artist", async () => {
      await renderLayout({
        ...releaseFixtureAlbum,
        project: projectFixtureBand
      })

      expect(
        screen.getByRole('link', {
          name: `Artist: ${projectFixtureBand.title}`
        })
      ).toHaveAttribute('href', `/artists/${projectFixtureBand.slug}`)
    })

    it("links a release's other project as a project", async () => {
      await renderLayout({
        ...releaseFixtureAlbum,
        project: { ...projectFixtureBand, type: 'recordLabel' }
      })

      expect(
        screen.getByRole('link', {
          name: `Project: ${projectFixtureBand.title}`
        })
      ).toHaveAttribute(
        'href',
        `/projects/${projectFixtureBand.slug}`
      )
    })

    it('dates any other project and links its category to /projects', async () => {
      await renderLayout({
        ...projectFixtureBand,
        type: 'eventSeries'
      })

      expect(document.querySelector('time')).not.toBeNull()

      expect(
        screen.getByRole('link', { name: /event series/i })
      ).toHaveAttribute('href', '/projects')
    })

    it("leaves a release's category link alone", async () => {
      await renderLayout(releaseFixtureAlbum)

      expect(
        screen.getByRole('link', { name: /album/i })
      ).toHaveAttribute('href', '/releases')
    })
  })

  it('renders a given header in place of the category, title and date', async () => {
    render(
      await ItemLayout({
        item: projectFixtureBand,
        header: <h1>About</h1>
      })
    )

    expect(
      screen.getByRole('heading', { level: 1 })
    ).toHaveTextContent('About')
    expect(
      screen.queryByText(projectFixtureBand.title)
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.queryByText(/2025/)).not.toBeInTheDocument()
  })

  it('uses the minimal header layout only for a given header', async () => {
    render(
      await ItemLayout({
        item: projectFixtureBand,
        header: <h1>About</h1>
      })
    )

    expect(screen.getByRole('article').parentElement).toHaveClass(
      'custom-header'
    )
  })

  it('keeps the centered header on page items', async () => {
    await renderLayout(projectFixtureBand)

    expect(screen.getByRole('article').parentElement).not.toHaveClass(
      'custom-header'
    )
  })
})

describe('ItemLayout contact info', () => {
  it('labels untitled entries for screen readers', async () => {
    render(
      await ItemLayout({
        item: {
          ...projectFixtureBand,
          contactInfo: [
            { title: 'Bookings', contact: 'book@example.com' },
            { contact: 'info@example.com' }
          ]
        }
      })
    )

    const address = screen
      .getByRole('article')
      .querySelector('address')!
    const [titled, untitled] =
      within(address).getAllByText(/@example\.com/)
    expect(titled).toHaveTextContent('Bookings: book@example.com')
    expect(untitled).toHaveTextContent('Contact: info@example.com')
    expect(within(address).getByText('Contact:')).toHaveClass(
      'visually-hidden'
    )
  })
})

describe('ItemLayout description', () => {
  it('renders the markdown subset and keeps other syntax literal', async () => {
    render(
      await ItemLayout({
        item: {
          ...projectFixtureBand,
          description:
            '**New** album\nout *now* on [Bandcamp](https://x.bandcamp.com)\n\n# not a heading\n[bad](javascript:alert(1))'
        }
      })
    )

    const article = screen.getByRole('article')
    expect(within(article).getByText('New').tagName).toBe('STRONG')
    expect(within(article).getByText('now').tagName).toBe('EM')
    expect(
      within(article).getByRole('link', { name: 'Bandcamp' })
    ).toHaveAttribute('href', 'https://x.bandcamp.com')
    expect(
      within(article).queryByRole('link', { name: 'bad' })
    ).toBeNull()
    expect(article.querySelector('h1, h2')).toHaveTextContent(
      projectFixtureBand.title
    )
    expect(article).toHaveTextContent('# not a heading')
  })
})

type LayoutItem = Parameters<typeof ItemLayout>[0]['item']

describe.each([
  ['an event', eventFixturePast],
  ['a release', releaseFixtureAlbum],
  ['a project', projectFixtureBand],
  [
    'the default project',
    { ...projectFixtureBand, isDefaultProject: true }
  ]
] as [string, LayoutItem][])('ItemLayout media on %s', (_, base) => {
  const images = [
    { ...imageFixture, type: 'press' as const, caption: 'Photo one' },
    {
      ...imageFixture,
      id: 'b5a0c1de-1111-4222-8333-944455556666',
      type: 'press' as const,
      caption: 'Photo two'
    }
  ]
  const coverImage = {
    ...imageFixture,
    id: 'e8d3f4a1-4444-4555-8666-c77788889999',
    caption: 'Cover'
  }
  const embedCodes = [
    { ...embedCodeFixture, caption: 'Video one' },
    {
      ...embedCodeFixture,
      id: 'd7c2e3f0-3333-4444-8555-b66677778888',
      caption: 'Video two'
    }
  ]

  async function renderItem(item: Partial<LayoutItem>) {
    render(
      await ItemLayout({
        item: {
          ...base,
          coverImage: undefined,
          images: undefined,
          embedCodes: undefined,
          ...item
        } as LayoutItem,
        children: <p>Children</p>
      })
    )
  }

  function queryRegion(name: string) {
    return screen.queryByRole('region', { name })
  }

  it('puts the cover image at the top of the article', async () => {
    await renderItem({ coverImage })

    const cover = screen.getByText('Cover').closest('figure')!
    const header = screen.getByRole('article').querySelector('header')
    expect(header?.nextElementSibling).toBe(cover)
  })

  it('keeps a lone embed and cover + 1 image inline in the article', async () => {
    await renderItem({
      coverImage,
      images: images.slice(0, 1),
      embedCodes: embedCodes.slice(0, 1)
    })

    const article = screen.getByRole('article')
    expect(article).toHaveTextContent('Video one')
    expect(article).toHaveTextContent('Photo one')
    expect(queryRegion('Video')).not.toBeInTheDocument()
    expect(queryRegion('Press images')).not.toBeInTheDocument()
  })

  it('carousels 2+ embeds and cover + 2 images, before the children', async () => {
    await renderItem({ coverImage, images, embedCodes })

    const media = queryRegion('Video')!
    const pressImages = queryRegion('Press images')!
    const children = screen.getByText('Children')

    expect(screen.getByRole('article')).not.toContainElement(media)
    expect(media.nextElementSibling).toBe(pressImages)
    expect(pressImages.nextElementSibling).toBe(children)
    expect(media).toHaveTextContent('Video two')
    expect(pressImages).toHaveTextContent('Photo two')
    expect(pressImages).not.toHaveTextContent('Cover')
  })

  function openImage(caption: string) {
    fireEvent.click(
      screen
        .getAllByText(caption)[0]
        .closest('figure')!
        .querySelector('button')!
    )
  }

  it('opens the cover in one lightbox that continues into the carousel', async () => {
    await renderItem({ coverImage, images })

    openImage('Cover')

    const dialog = screen.getByRole('dialog', { name: 'Image 1 / 3' })
    expect(within(dialog).getByText('Cover')).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: 'Next image' })
    )
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'Image 2 / 3'
    )
    expect(
      within(screen.getByRole('dialog')).getByText('Photo one')
    ).toBeInTheDocument()
  })

  it('opens a carousel image at its place among all the page images', async () => {
    await renderItem({ coverImage, images })

    openImage('Photo two')

    expect(
      screen.getByRole('dialog', { name: 'Image 3 / 3' })
    ).toBeInTheDocument()
  })

  it('includes an inline image after the cover', async () => {
    await renderItem({ coverImage, images: images.slice(0, 1) })

    openImage('Photo one')

    expect(
      screen.getByRole('dialog', { name: 'Image 2 / 2' })
    ).toBeInTheDocument()
  })

  it('keeps 2 images inline without a cover', async () => {
    await renderItem({ images })

    const article = screen.getByRole('article')
    expect(article).toHaveTextContent('Photo one')
    expect(article).toHaveTextContent('Photo two')
    expect(queryRegion('Press images')).not.toBeInTheDocument()
  })
})
