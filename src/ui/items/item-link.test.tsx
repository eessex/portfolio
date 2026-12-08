import { fireEvent, render, screen } from '@testing-library/react'

import { ItemLink } from '@/ui/items/item-link'

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    prefetch,
    ...props
  }: React.ComponentProps<'a'> & { prefetch?: boolean | 'auto' }) => (
    <a {...props} data-prefetch={String(prefetch)} />
  )
}))

function renderLink(props?: { isActive?: boolean }) {
  render(
    <ItemLink href='/releases/a' {...props}>
      A
    </ItemLink>
  )
  return screen.getByRole('link')
}

describe('ItemLink', () => {
  it('preloads only the shared shell at first', () => {
    expect(renderLink()).toHaveAttribute('data-prefetch', 'auto')
  })

  it('preloads the item on hover', () => {
    const link = renderLink()

    fireEvent.mouseEnter(link)

    expect(link).toHaveAttribute('data-prefetch', 'true')
  })

  it('preloads the item on focus', () => {
    const link = renderLink()

    fireEvent.focus(link)

    expect(link).toHaveAttribute('data-prefetch', 'true')
  })

  it('preloads the item when its wider target is active', () => {
    expect(renderLink({ isActive: true })).toHaveAttribute(
      'data-prefetch',
      'true'
    )
  })
})
