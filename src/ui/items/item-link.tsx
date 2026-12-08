'use client'

import NextLink from 'next/link'
import { type ComponentProps, useState } from 'react'

/**
 * A link to a page item. It preloads the route's shared shell like
 * any link, and the item itself only once the visitor hovers or
 * focuses it, so a list costs one item request per likely click
 * rather than one per visible link.
 */
export function ItemLink({
  isActive = false,
  onFocus,
  onMouseEnter,
  ...props
}: Omit<ComponentProps<typeof NextLink>, 'prefetch'> & {
  /** intent shown on a wider target, e.g. the link's table row */
  isActive?: boolean
}) {
  const [isIntended, setIsIntended] = useState(false)

  return (
    <NextLink
      {...props}
      prefetch={isActive || isIntended ? true : 'auto'}
      onMouseEnter={(e) => {
        setIsIntended(true)
        onMouseEnter?.(e)
      }}
      onFocus={(e) => {
        setIsIntended(true)
        onFocus?.(e)
      }}
    />
  )
}
