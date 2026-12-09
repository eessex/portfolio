import type { PublishedEditionClient } from '@/lib/published-editions/schemas/client'
import type { ReleaseClient } from '@/lib/releases/types'
import { formattedDateTime } from '@/ui/format/dates'

type CombinedEdition = {
  publisher: PublishedEditionClient['publisher']
  /** as shown; undefined where dates aren't */
  date?: string
  formats: string[]
}

/** Joins the formats of editions that would otherwise read the same. */
function combinePublishedEditions(
  publishedEditions: PublishedEditionClient[],
  isDateShown: boolean
) {
  const combined: CombinedEdition[] = []

  publishedEditions.forEach(({ format, publisher, publishDate }) => {
    const date = isDateShown
      ? formattedDateTime(publishDate, 'xxs')
      : undefined
    const existing = combined.find(
      (item) =>
        item.publisher?.id === publisher?.id && item.date === date
    )
    if (!existing) {
      combined.push({ publisher, date, formats: [format] })
    } else if (!existing.formats.includes(format)) {
      existing.formats.push(format)
    }
  })

  return combined
}

/** e.g. "LP, Cassette & Digital" */
function joinFormats(formats: string[]) {
  return formats.length > 1
    ? `${formats.slice(0, -1).join(', ')} & ${formats.at(-1)}`
    : formats[0]
}

export function PublishedEditionsCombined({
  publishedEditions,
  format = 'lg',
  hiddenPublisherId
}: {
  publishedEditions: ReleaseClient['publishedEditions']
  format?: 'sm' | 'lg'
  /** omitted when it's the release's only publisher */
  hiddenPublisherId?: string
}) {
  if (!publishedEditions || publishedEditions.length === 0)
    return null

  const isPublisherHidden =
    !!hiddenPublisherId &&
    publishedEditions.every(
      ({ publisher }) =>
        !publisher || publisher.id === hiddenPublisherId
    )

  return (
    <div>
      {format === 'lg' && (
        <h4 className='visually-hidden'>Published by:</h4>
      )}
      <ul>
        {combinePublishedEditions(
          publishedEditions,
          format === 'lg'
        ).map(({ publisher, date, formats }) => (
          <li key={`${publisher?.id}-${date}`}>
            {[
              joinFormats(formats),
              isPublisherHidden ? undefined : publisher?.name,
              date
            ]
              .filter(Boolean)
              .join(', ')}
          </li>
        ))}
      </ul>
    </div>
  )
}
