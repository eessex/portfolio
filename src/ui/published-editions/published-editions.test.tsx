import { render, screen } from '@testing-library/react'

import { publishedEditionFixtureAlpha } from '@/lib/published-editions/fixtures'
import type { PublishedEditionClient } from '@/lib/published-editions/schemas/client'
import {
  publisherFixtureAlpha,
  publisherFixtureBeta
} from '@/lib/publishers/fixtures'
import { PublishedEditionsCombined } from '@/ui/published-editions/published-editions'

const houseLp = {
  ...publishedEditionFixtureAlpha,
  format: 'LP',
  publisher: publisherFixtureAlpha
} as PublishedEditionClient
const houseDigital = {
  ...houseLp,
  id: 'c3b8c8e2-4f8a-4c2a-9e2a-2f8b8c8e2f8a',
  format: 'Digital'
} as PublishedEditionClient
const coRelease = {
  ...houseLp,
  id: 'e3b8c8e2-4f8a-4c2a-9e2a-2f8b8c8e2f8a',
  format: 'Cassette',
  publisherId: publisherFixtureBeta.id,
  publisher: publisherFixtureBeta
} as PublishedEditionClient

function items() {
  return screen.getAllByRole('listitem').map((li) => li.textContent)
}

describe('PublishedEditionsCombined', () => {
  it('names every publisher by default', () => {
    render(
      <PublishedEditionsCombined
        publishedEditions={[houseLp, houseDigital, coRelease]}
        format='sm'
      />
    )

    expect(items()).toEqual([
      `LP & Digital, ${publisherFixtureAlpha.name}`,
      `Cassette, ${publisherFixtureBeta.name}`
    ])
  })

  it('leaves out the hidden publisher’s name when it’s the only one', () => {
    render(
      <PublishedEditionsCombined
        publishedEditions={[houseLp, houseDigital]}
        format='sm'
        hiddenPublisherId={publisherFixtureAlpha.id}
      />
    )

    expect(items()).toEqual(['LP & Digital'])
  })

  it('names every publisher of a co-release, the hidden one included', () => {
    render(
      <PublishedEditionsCombined
        publishedEditions={[houseLp, houseDigital, coRelease]}
        format='sm'
        hiddenPublisherId={publisherFixtureAlpha.id}
      />
    )

    expect(items()).toEqual([
      `LP & Digital, ${publisherFixtureAlpha.name}`,
      `Cassette, ${publisherFixtureBeta.name}`
    ])
  })

  describe('editions published on different days', () => {
    const lp = {
      ...houseLp,
      publishDate: new Date('2024-06-18')
    }
    const cassette = {
      ...houseLp,
      format: 'Cassette',
      publishDate: new Date('2024-06-19')
    } as PublishedEditionClient
    const reissue = {
      ...houseDigital,
      publishDate: new Date('2025-01-01')
    }
    const { name } = publisherFixtureAlpha

    it('joins their formats in lists, which show no date', () => {
      const repress = { ...lp, publishDate: new Date('2025-01-01') }
      render(
        <PublishedEditionsCombined
          publishedEditions={[lp, cassette, reissue, repress]}
          format='sm'
        />
      )

      expect(items()).toEqual([`LP, Cassette & Digital, ${name}`])
    })

    it('joins only those of the same year where the year shows', () => {
      render(
        <PublishedEditionsCombined
          publishedEditions={[lp, cassette, reissue]}
        />
      )

      expect(items()).toEqual([
        `LP & Cassette, ${name}, 2024`,
        `Digital, ${name}, 2025`
      ])
    })
  })

  it('keeps the date without a stray comma in the long format', () => {
    render(
      <PublishedEditionsCombined
        publishedEditions={[houseLp]}
        hiddenPublisherId={publisherFixtureAlpha.id}
      />
    )

    expect(items()[0]).toMatch(/^LP, [^,]+$/)
    expect(items()[0]).not.toContain(publisherFixtureAlpha.name)
  })
})
