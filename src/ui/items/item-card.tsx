import clsx from 'clsx'
import React from 'react'

import { MOBILE_CONTENT_SIZE } from '@/lib/images/util'
import type { SiteKind } from '@/lib/projects/site-profile'
import type { PageItemClient } from '@/lib/types'
import { formattedItemType } from '@/ui/format/items'
import {
  FormattedItemDate,
  isItemDateShown
} from '@/ui/items/item-date'
import { ItemLink } from '@/ui/items/item-link'
import {
  itemCategory,
  ItemCoverImage,
  ItemImageBadge,
  itemMedia,
  ItemMediaIcons,
  ItemTitle
} from '@/ui/items/item-parts'
import styles from '@/ui/items/items.module.scss'
import { itemUrl } from '@/ui/routes'

export function ItemCard({
  children,
  className,
  externalLink,
  imageSize,
  index,
  isBadgeOnImage,
  isFeatured,
  isCategoryVisible,
  isLazy,
  isMediaIconsVisible,
  isPathTypeVisible,
  isTextOnly,
  item,
  siteKind
}: {
  children?: React.ReactNode
  className?: string
  externalLink?: React.ReactNode
  /** overrides the list/featured image width, e.g. a carousel's row height × aspect */
  imageSize?: { width: number; sizes: string }
  index?: number
  /**
   * Shows the unpublished badge on the image's corner, and a square
   * placeholder (to hold it) when there's no cover
   */
  isBadgeOnImage?: boolean
  isFeatured?: boolean
  isCategoryVisible?: boolean
  /** lazy-loads the image, never prioritized (e.g. below the fold) */
  isLazy?: boolean
  /** audio/video icons in the card's bottom-right corner */
  isMediaIconsVisible?: boolean
  isPathTypeVisible?: boolean
  isTextOnly?: boolean
  item: PageItemClient
  /** a label's roster artists link to `/artists` and show no dates */
  siteKind?: SiteKind
}) {
  if (!item) return null
  const linkTarget = itemUrl(item, siteKind)
  const category = isCategoryVisible && itemCategory(item)
  const media = itemMedia(item)
  return (
    <article
      className={clsx(
        styles.card,
        isFeatured && styles['featured-card'],
        className
      )}
    >
      {(item.coverImage || isBadgeOnImage) && !isTextOnly && (
        <ItemLink
          href={linkTarget}
          aria-hidden='true'
          tabIndex={-1}
          className={styles['card-media']}
        >
          {item.coverImage ? (
            <ItemCoverImage
              image={item.coverImage}
              width={imageSize?.width ?? (isFeatured ? 680 : 350)}
              sizes={
                imageSize?.sizes ??
                (isFeatured
                  ? `(max-width: 768px) ${MOBILE_CONTENT_SIZE}, 680px`
                  : '(max-width: 768px) 50vw, 350px')
              }
              index={index}
              isFeatured={isFeatured}
              isLazy={isLazy}
              priorityBefore={2}
              lazyAfter={4}
            />
          ) : (
            <span className={styles['card-placeholder']} />
          )}
          {isBadgeOnImage && <ItemImageBadge item={item} />}
        </ItemLink>
      )}
      <div className={styles['card-meta']}>
        {isPathTypeVisible && (
          <p className={styles['card-item-type']}>
            {formattedItemType(item.path)}
          </p>
        )}

        <h3 className={styles['card-title']}>
          <ItemLink href={linkTarget}>
            <ItemTitle item={item} isBadgeOnImage={isBadgeOnImage} />
          </ItemLink>
        </h3>

        {category && (
          <p className={styles['card-item-type'] + ' category'}>
            {category}
          </p>
        )}

        {isItemDateShown(item, siteKind) && (
          <p className={styles['card-item-date']}>
            <FormattedItemDate item={item} />
          </p>
        )}

        {isMediaIconsVisible && (media.isAudio || media.isVideo) && (
          <p className={styles['card-media-icons']}>
            <ItemMediaIcons {...media} />
          </p>
        )}

        {children}

        <p className={styles['card-external-link']}>{externalLink}</p>
      </div>
    </article>
  )
}
