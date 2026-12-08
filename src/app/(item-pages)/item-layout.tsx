import clsx from 'clsx'
import NextLink from 'next/link'
import type { Metadata } from 'next/types'
import { Suspense } from 'react'

import { EditItemHeader } from '@/app/(item-pages)/admin-header'
import styles from '@/app/(item-pages)/item-layout.module.scss'
import {
  type PageHome,
  resolvePageItem
} from '@/app/(item-pages)/resolve-page-item'
import type { EventClient } from '@/lib/events/types'
import { ogImage } from '@/lib/images/util'
import { ARTIST_LABEL, PROJECT_LABEL } from '@/lib/projects/labels'
import { siteIdentity } from '@/lib/projects/site-identity'
import {
  isRosterProject,
  type SiteKind
} from '@/lib/projects/site-profile'
import type { ProjectClient } from '@/lib/projects/types'
import type { ReleaseClient } from '@/lib/releases/types'
import { ARTISTS_PATH, type PagePath, PagePaths } from '@/lib/schemas'
import type {
  PageDataResponse,
  PageItemClient,
  PageItemProps,
  PageItemResponseWithCursor
} from '@/lib/types'
import { DraftBadge } from '@/ui/badges/draft-badge'
import { TicketButton } from '@/ui/buttons/ticket-button'
import { EmbedCodes } from '@/ui/embed-codes/embed-codes'
import { EmbedCodesCarousel } from '@/ui/embed-codes/embed-codes-carousel'
import { formattedDateTime } from '@/ui/format/dates'
import {
  formattedItemTitle,
  formattedItemType
} from '@/ui/format/items'
import {
  GalleryImageFigure,
  ImageGallery
} from '@/ui/images/image-gallery'
import {
  ImageInline,
  ImagesCarousel
} from '@/ui/images/images-carousel'
import {
  FormattedItemDate,
  isItemDateShown,
  itemDisplayDateFormat
} from '@/ui/items/item-date'
import { LinksList } from '@/ui/links/link-list'
import { PublishedEditionsCombined } from '@/ui/published-editions/published-editions'
import { RichText } from '@/ui/rich-text/rich-text'
import { itemEditUrl, itemUrl } from '@/ui/routes'
import { formatVenueInline } from '@/ui/venues/format-venue-inline'

const IMAGES_CAROUSEL_MIN = 3

export default async function ItemLayout({
  item,
  header,
  children
}: {
  item: PageItemClient
  /**
   * Replaces the default header (category, title, date, venue, ticket
   * link) and switches to the minimal, left-aligned layout, e.g.
   * `/about`'s "About" heading.
   */
  header?: React.ReactNode
  children?: React.ReactNode
}) {
  const { project } = item as EventClient
  const { contactInfo } = item as ProjectClient
  const { kind } = await siteIdentity()
  const images = item.images ?? []
  const embedCodes = item.embedCodes ?? []

  // carousels sit below the article: 2+ embeds, or 3+ images counting
  // the cover (which `images` leaves out)
  const isEmbedsCarousel = embedCodes.length > 1
  const imageCount = images.length + (item.coverImage ? 1 : 0)
  const isImagesCarousel = imageCount >= IMAGES_CAROUSEL_MIN
  // one lightbox in page order: the cover, then the rest
  const galleryImages = item.coverImage
    ? [item.coverImage, ...images]
    : images

  return (
    <ImageGallery images={galleryImages}>
      <Suspense fallback={null}>
        <EditItemHeader href={itemEditUrl(item)} />
      </Suspense>

      <div
        className={clsx(
          styles['item-layout'],
          header !== undefined && styles['custom-header']
        )}
      >
        <article>
          <header>
            {header ?? <ItemHeader item={item} siteKind={kind} />}
          </header>

          {item.coverImage && (
            <GalleryImageFigure image={item.coverImage} isPriority />
          )}

          {item.description && (
            <RichText
              text={item.description}
              className={styles.description}
            />
          )}

          {!!contactInfo?.length && (
            <address>
              {contactInfo.map(({ title, contact }, i) => (
                <p key={i}>
                  {title ? (
                    <b>{title}: </b>
                  ) : (
                    // context for screen readers; <address> isn't announced
                    <span className='visually-hidden'>Contact: </span>
                  )}
                  {contact}
                </p>
              ))}
            </address>
          )}

          {item.links && <LinksList links={item.links} />}

          {project && !project.isDefaultProject && (
            <p>
              <NextLink
                href={itemUrl(project, kind)}
                className='button-outline button-sm'
              >
                <b>
                  {isRosterProject(project.type, kind)
                    ? ARTIST_LABEL
                    : PROJECT_LABEL}
                  :
                </b>{' '}
                {project.title}
              </NextLink>
            </p>
          )}

          {!!embedCodes.length && !isEmbedsCarousel && (
            <EmbedCodes embedCodes={embedCodes} />
          )}

          {!isImagesCarousel &&
            images.map((image) => (
              <ImageInline key={image.id} image={image} />
            ))}
        </article>

        {isEmbedsCarousel && (
          <EmbedCodesCarousel embedCodes={embedCodes} />
        )}

        {isImagesCarousel && <ImagesCarousel images={images} />}

        {children}
      </div>
    </ImageGallery>
  )
}

/** A page item's index; a label's roster artist's is `/artists`. */
function itemCategoryHref(item: PageItemClient, kind: SiteKind) {
  return item.path === PagePaths.projects &&
    isRosterProject((item as ProjectClient).type, kind)
    ? `/${ARTISTS_PATH}`
    : `/${item.path}`
}

/** A page item's own header: category, title, date, venue, tickets. */
function ItemHeader({
  item,
  siteKind
}: {
  item: PageItemClient
  siteKind: SiteKind
}) {
  const { publishedEditions } = item as ReleaseClient
  const { ticketLink, venue, isUpcoming } = item as EventClient

  function category() {
    switch (item.path) {
      case PagePaths.projects:
      case PagePaths.releases:
        return formattedItemType(
          (item as ReleaseClient | ProjectClient).type || item.path,
          isUpcoming
        )
      default:
        return formattedItemType(item.path, isUpcoming)
    }
  }

  return (
    <>
      <p className='category'>
        <NextLink href={itemCategoryHref(item, siteKind)}>
          {category()}
        </NextLink>
        {!item.isPublished && <DraftBadge />}
      </p>

      <h1>{formattedItemTitle(item)}</h1>

      {publishedEditions ? (
        <PublishedEditionsCombined
          publishedEditions={publishedEditions}
        />
      ) : (
        isItemDateShown(item, siteKind) && (
          <p>
            <FormattedItemDate
              item={item}
              timezone={(item as EventClient).venue?.timezone}
            />
          </p>
        )
      )}

      {venue && (
        <p className={styles.venue}>
          {venue.url ? (
            <a
              href={venue.url}
              target='_blank'
              rel='noopener noreferrer'
            >
              {formatVenueInline({ venue })}
            </a>
          ) : (
            formatVenueInline({ venue })
          )}
        </p>
      )}

      {ticketLink && isUpcoming && (
        <p className={styles['ticket-link']}>
          <TicketButton url={ticketLink} />
        </p>
      )}
    </>
  )
}

export async function generateItemMetadata(
  params: PageItemProps['params'],
  pagePath: PagePath,
  fetchById: (
    id: string,
    isIncludingUnpublished: boolean
  ) => Promise<PageItemClient | undefined>,
  home?: PageHome<PageItemClient>
): Promise<Metadata> {
  const basePath = home?.basePath ?? pagePath
  const { slug } = await params
  const { item } = await resolvePageItem(
    pagePath,
    slug,
    fetchById,
    home
  )

  const description = generateItemDescription(item)
  const { coverImage } = item
  const coverOgImage = coverImage && ogImage(coverImage)
  const images = coverOgImage && [
    {
      ...coverOgImage,
      alt: coverImage.alt || ''
    }
  ]
  const openGraph = images ? { images } : undefined

  return {
    title: `${formattedItemType(basePath)} | ${formattedItemTitle(item)}`,
    description,
    openGraph
  }
}

function generateEventDescription(item: PageItemClient) {
  const { startTime, venue } = item as EventClient
  const dateFormat = itemDisplayDateFormat(item)

  return `Live event at ${venue?.name || ''} on ${formattedDateTime(startTime, dateFormat, venue?.timezone)}.`
}

function generateItemDescription(item: PageItemClient) {
  if (item.shortDescription) {
    return item.shortDescription
  }

  switch (item.path) {
    case PagePaths.events:
      return generateEventDescription(item)
    default:
      return undefined
  }
}

// Cache Components requires a non-empty generateStaticParams. When there are
// no public slugs (nothing published yet), fall back to placeholder slug.
// Real slugs still render via dynamicParams.
export const placeholderStaticParamSlug = '__placeholder__'

export async function generateItemStaticParams<
  T extends PageItemClient,
  S extends PageDataResponse
>(fetchFn: () => Promise<PageItemResponseWithCursor<T, S>>) {
  const items = await fetchFn()
  const params = Object.values(items.res)
    .flat()
    .map((i) => ({ slug: (i as T).slug }))

  return params.length
    ? params
    : [{ slug: placeholderStaticParamSlug }]
}
