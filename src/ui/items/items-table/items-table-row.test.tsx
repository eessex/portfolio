import { fireEvent, render } from '@testing-library/react'

import { imageFixture } from '@/lib/images/fixtures'
import { linkFixture } from '@/lib/links/fixtures'
import { projectFixtureBand } from '@/lib/projects/fixtures'
import type { ProjectClient } from '@/lib/projects/types'
import { EmbeddedItemTypes, PagePaths } from '@/lib/schemas'
import { ItemsTableRow } from '@/ui/items/items-table/items-table-row'
import { itemUrl } from '@/ui/routes'

const pushMock = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock })
}))

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    prefetch,
    ...props
  }: React.ComponentProps<'a'> & { prefetch?: boolean | 'auto' }) => (
    <a {...props} data-prefetch={String(prefetch)} />
  )
}))

function renderRow(item: ProjectClient, isExpanded: boolean) {
  const { container } = render(
    <table>
      <tbody>
        <ItemsTableRow
          item={item}
          itemType={PagePaths.projects}
          isExpanded={isExpanded}
        />
      </tbody>
    </table>
  )
  return container.querySelector('tr')!
}

describe('ItemsTableRow', () => {
  it('links a label’s roster row to /artists, with no date', () => {
    const { container } = render(
      <table>
        <tbody>
          <ItemsTableRow
            item={projectFixtureBand}
            itemType={PagePaths.projects}
            siteKind='label'
          />
        </tbody>
      </table>
    )

    expect(container.querySelector('time')).toBeNull()
    expect(container.querySelector('a')).toHaveAttribute(
      'href',
      `/artists/${projectFixtureBand.slug}`
    )

    const row = renderRow(projectFixtureBand, false)
    expect(row.querySelector('time')).not.toBeNull()
    expect(row.querySelector('a')).toHaveAttribute(
      'href',
      `/projects/${projectFixtureBand.slug}`
    )
  })

  it('sizes an expanded card by its cover aspect', () => {
    const row = renderRow(
      {
        ...projectFixtureBand,
        coverImage: { ...imageFixture, aspect: 1.5 }
      },
      true
    )

    expect(row.style.getPropertyValue('--aspect')).toBe('1.5')
  })

  it('sizes an expanded card without a cover as a square', () => {
    const row = renderRow(
      { ...projectFixtureBand, coverImage: undefined },
      true
    )

    expect(row.style.getPropertyValue('--aspect')).toBe('1')
    expect(row.querySelector('td')).toBeEmptyDOMElement()
  })

  it('sets no aspect on a compact row', () => {
    const row = renderRow(projectFixtureBand, false)

    expect(row.style.getPropertyValue('--aspect')).toBe('')
  })

  it('puts an expanded draft row’s badge on the image, not the title', () => {
    const row = renderRow(
      { ...projectFixtureBand, isPublished: false },
      true
    )

    const [imageCell] = row.querySelectorAll('td')
    expect(imageCell.querySelector('mark')).toHaveTextContent(
      'Unpublished'
    )
    const titleLink = row.querySelector('a')!
    expect(titleLink.querySelector('mark')).toBeNull()
    expect(
      titleLink.querySelector('.visually-hidden')
    ).toHaveTextContent('Unpublished')
  })

  it('keeps a compact draft row’s badge in the title', () => {
    const row = renderRow(
      { ...projectFixtureBand, isPublished: false },
      false
    )

    expect(row.querySelector('a mark')).toHaveTextContent(
      'Unpublished'
    )
  })

  describe('navigation', () => {
    const href = itemUrl(projectFixtureBand)

    beforeEach(() => pushMock.mockClear())

    it('navigates in-app on a row click', () => {
      fireEvent.click(renderRow(projectFixtureBand, false))

      expect(pushMock).toHaveBeenCalledWith(href)
    })

    it.each(['metaKey', 'ctrlKey', 'shiftKey'])(
      'leaves a %s click alone',
      (modifier) => {
        fireEvent.click(renderRow(projectFixtureBand, false), {
          [modifier]: true
        })

        expect(pushMock).not.toHaveBeenCalled()
      }
    )

    it('leaves a click on the title to its link', () => {
      const row = renderRow(projectFixtureBand, false)

      fireEvent.click(row.querySelector('a')!)

      expect(pushMock).not.toHaveBeenCalled()
    })

    it.each(['Enter', ' '])('navigates on %j', (key) => {
      fireEvent.keyDown(renderRow(projectFixtureBand, false), { key })

      expect(pushMock).toHaveBeenCalledWith(href)
    })

    it('leaves a key pressed on the title to its link', () => {
      const row = renderRow(projectFixtureBand, false)

      fireEvent.keyDown(row.querySelector('a')!, { key: 'Enter' })

      expect(pushMock).not.toHaveBeenCalled()
    })

    it('preloads the item once the row is hovered or focused', () => {
      const hovered = renderRow(projectFixtureBand, false)
      const titleLink = hovered.querySelector('a')!
      expect(titleLink).toHaveAttribute('data-prefetch', 'auto')

      fireEvent.mouseEnter(hovered)

      expect(titleLink).toHaveAttribute('data-prefetch', 'true')

      const focused = renderRow(projectFixtureBand, false)
      fireEvent.focus(focused)

      expect(focused.querySelector('a')).toHaveAttribute(
        'data-prefetch',
        'true'
      )
    })

    it('opens an embedded item’s edit page for an admin only', () => {
      function renderLinkRow(isAdmin: boolean) {
        const { container } = render(
          <table>
            <tbody>
              <ItemsTableRow
                item={linkFixture}
                itemType={EmbeddedItemTypes.links}
                isAdmin={isAdmin}
              />
            </tbody>
          </table>
        )
        return container.querySelector('tr')!
      }

      fireEvent.click(renderLinkRow(false))
      expect(pushMock).not.toHaveBeenCalled()

      fireEvent.click(renderLinkRow(true))
      expect(pushMock).toHaveBeenCalledTimes(1)
    })
  })
})
