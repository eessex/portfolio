// sharp's format name → stored extension and Content-Type
export const uploadFormats: Record<
  string,
  { ext: string; contentType: string }
> = {
  jpeg: { ext: 'jpg', contentType: 'image/jpeg' },
  png: { ext: 'png', contentType: 'image/png' },
  webp: { ext: 'webp', contentType: 'image/webp' },
  gif: { ext: 'gif', contentType: 'image/gif' },
  svg: { ext: 'svg', contentType: 'image/svg+xml' }
}

/** For paths that store bytes as-is: SVG must go through sanitizeSvg. */
export function rasterUploadFormat(format: string | undefined) {
  return format && format !== 'svg'
    ? uploadFormats[format]
    : undefined
}

export const ACCEPTED_IMAGE_TYPES = Object.values(uploadFormats).map(
  ({ contentType }) => contentType
)

/** SVG only where a picker allows it: the site icon and logo. */
export function acceptedImageTypes(isSvgAllowed = false) {
  return isSvgAllowed
    ? ACCEPTED_IMAGE_TYPES
    : ACCEPTED_IMAGE_TYPES.filter(
        (type) => type !== uploadFormats.svg!.contentType
      )
}

export function acceptedFormatsText(isSvgAllowed = false) {
  return isSvgAllowed
    ? 'JPEG, PNG, WebP, GIF or SVG'
    : 'JPEG, PNG, WebP or GIF'
}

// The browser uploads straight to storage, so no function body cap applies
export const MAX_UPLOAD_FILE_SIZE = 10 * 1000 * 1000

/**
 * How long a client upload token stays valid. Every part of a
 * multipart upload is authorised with it, so it covers a slow link:
 * 10 MB in an hour is ~22 kbps.
 */
export const UPLOAD_TOKEN_TTL_MS = 60 * 60 * 1000

/**
 * Staged uploads no save picked up are deleted after this, and a
 * retried save reuses an upload's row only this long after it was
 * inserted. A form left open longer has to add its new images again.
 */
export const STALE_UPLOAD_AGE_MS = 7 * 24 * 60 * 60 * 1000

/**
 * A page loaded before direct upload still posts the file itself; this
 * cap lets the save reach the action and ask for a reload. Vercel caps
 * a function body at ~4.5 MB anyway.
 */
export const SERVER_ACTION_BODY_SIZE_LIMIT = '4.5mb'

/** Above this, the browser uploads in parallel parts. */
export const MULTIPART_UPLOAD_SIZE = 5 * 1000 * 1000

// Below this, nothing on the site looks right
export const MIN_SHORT_EDGE = 600

// per frame, so a crafted file can't exhaust memory when decoded
export const MAX_INPUT_PIXELS = 40_000_000

// every frame together, since variants decode them all; a real
// 441-frame 1265×704 GIF is 393 MP
export const MAX_ANIMATION_PIXELS = 500_000_000

/** width / height bounds; the images.aspect schema enforces them */
export const MIN_ASPECT = 0.1
export const MAX_ASPECT = 10

/** Widths served; next/image picks from these. */
export const IMAGE_FORMATS: ['image/webp'] = ['image/webp']
// 800: full-width covers on phones need 665–690px, just over 640
export const DEVICE_SIZES = [640, 800, 1200, 1600]
// 192: compact rows' 92px thumbnails at 2x
export const IMAGE_SIZES = [192, 256]

// full-width content on mobile, inside the page's 16px side gutters
export const MOBILE_CONTENT_SIZE = 'calc(100vw - 32px)'

// widths per version, ascending; frozen once shipped
const VARIANT_WIDTHS_BY_VERSION: Record<number, readonly number[]> = {
  1: [256, 640, 800, 1200, 1600],
  2: [192, 256, 640, 800, 1200, 1600],
  3: [192, 256, 640, 800, 1200, 1600]
}

/** Bump with a new widths entry; rows regenerate on save. */
export const VARIANT_VERSION = 3

export const VARIANT_QUALITY = 85

// from this version, no width past the first at or above the original's
const CAPPED_WIDTHS_VERSION = 3

/** The current version's widths; uploads get `writtenVariantWidths`. */
export const VARIANT_WIDTHS =
  VARIANT_WIDTHS_BY_VERSION[VARIANT_VERSION]!

/** Every version this code knows the widths of. */
export const VARIANT_VERSIONS = Object.keys(
  VARIANT_WIDTHS_BY_VERSION
).map(Number)

// an unknown version's widths, for deleting its files best-effort
const ALL_VARIANT_WIDTHS = [
  ...new Set(Object.values(VARIANT_WIDTHS_BY_VERSION).flat())
].sort((a, b) => a - b)

/** A version's widths; an unknown one gets every known width. */
export function variantWidths(version: number) {
  return VARIANT_WIDTHS_BY_VERSION[version] ?? ALL_VARIANT_WIDTHS
}

/** v3+ write widths only up to the first ≥ the original's. */
export function writtenVariantWidths(
  version: number,
  originalWidth: number
) {
  const widths = variantWidths(version)
  if (version < CAPPED_WIDTHS_VERSION) return widths
  const last = widths.findIndex((w) => w >= originalWidth)
  return last === -1 ? widths : widths.slice(0, last + 1)
}

// cached reads that embed images, through build_image_json
export const IMAGE_CACHE_TAGS = [
  'images',
  'releases',
  'events',
  'projects',
  'settings'
]

export const OG_IMAGE_WIDTH = 1200

interface SizedImage {
  width?: number
  height?: number
  /** until every row has a size; embed covers have only this */
  aspect?: number
  variantVersion?: number
}

/**
 * width / height. A row's size is used once its variants are written,
 * since the backfill re-reads it after EXIF rotation and corrects its
 * aspect too; until then its saved aspect is kept, so nothing changes
 * before the backfill.
 */
export function imageAspect(image: SizedImage) {
  const isSizeOriented = (image.variantVersion ?? 0) > 0
  if (image.aspect && !isSizeOriented) return image.aspect
  if (image.width && image.height) return image.width / image.height
  return image.aspect ?? 1
}

interface VariantImage {
  url: string
  format?: string
  variantVersion?: number
  /** the original's, which decides its written widths from v3 */
  width?: number
}

/** Sanitized on upload and served as-is: no variants, no optimizer. */
export function isSvg(image: { format?: string }) {
  return image.format === 'svg'
}

/** Whether its WebP widths exist and are known, ie it skips the optimizer. */
export function hasVariants(image: VariantImage) {
  const version = image.variantVersion
  return (
    !!image.format &&
    version !== undefined &&
    version in VARIANT_WIDTHS_BY_VERSION &&
    // guessed widths would request files never written
    (version < CAPPED_WIDTHS_VERSION || !!image.width)
  )
}

/** Older variants, regenerated on save; none waits for the backfill. */
export function hasStaleVariants(image: {
  format?: string
  variantVersion?: number
}) {
  const version = image.variantVersion ?? 0
  return (
    !!image.format &&
    !isSvg(image) &&
    version > 0 &&
    version < VARIANT_VERSION
  )
}

/**
 * The smallest written width at least `width` wide, else the largest.
 * A variant is never wider than its original, so it may be narrower.
 */
export function variantWidth(
  width: number,
  version: number,
  originalWidth = Infinity
) {
  const widths = writtenVariantWidths(version, originalWidth)
  return widths.find((w) => w >= width) ?? widths[widths.length - 1]!
}

/**
 * A variant's file name after its id. Versioned so a regenerated
 * variant gets a new URL past year-long caches.
 */
export function variantSuffix(width: number, version: number) {
  return `_v${version}_${width}.webp`
}

/**
 * A variant's URL from its original's: `images/{id}.{ext}` →
 * `images/{id}_v{n}_{w}.webp`, so the client needs no storage host.
 */
export function imageVariantUrl(
  originalUrl: string,
  width: number,
  version: number,
  originalWidth?: number
) {
  return originalUrl.replace(
    /\.[a-z0-9]+$/i,
    variantSuffix(
      variantWidth(width, version, originalWidth),
      version
    )
  )
}

/**
 * Open Graph image: the 1200 variant at its true size, if it exists.
 * None for SVG, which link previews don't render.
 */
export function ogImage(image: SizedImage & VariantImage) {
  if (isSvg(image)) return undefined
  const aspect = imageAspect(image)
  if (!hasVariants(image)) {
    return {
      url: image.url,
      width: OG_IMAGE_WIDTH,
      height: Math.round(OG_IMAGE_WIDTH / aspect)
    }
  }
  const width = Math.min(
    OG_IMAGE_WIDTH,
    image.width ?? OG_IMAGE_WIDTH
  )
  return {
    url: imageVariantUrl(
      image.url,
      OG_IMAGE_WIDTH,
      image.variantVersion!,
      image.width
    ),
    width,
    height: Math.round(width / aspect),
    type: 'image/webp'
  }
}

export function formatMegabytes(bytes: number) {
  return `${Number((bytes / 1000 / 1000).toFixed(1))} MB`
}

export function badAspectMessage(name: string) {
  return `"${name}" is too long and thin. Choose an image no more than ${MAX_ASPECT} times as wide as it is tall, or as tall as it is wide`
}

export function tooManyPixelsMessage(name: string) {
  return `"${name}" is too large. Choose an image of at most ${MAX_INPUT_PIXELS / 1_000_000} megapixels`
}

export function animationTooLargeMessage(name: string) {
  return `"${name}" has too many frames for its size. Choose a shorter or smaller animation`
}

export function tooSmallMessage(name: string) {
  return `"${name}" is too small. Choose an image at least ${MIN_SHORT_EDGE}px on its short edge`
}
