/**
 * Server-only, deliberately not a `'use server'` module: its exports
 * would otherwise be public server actions.
 */
import sharp, { type ResizeOptions } from 'sharp'

import type { ImageFormat } from '@/lib/images/schemas/db'
import {
  copyKeptExif,
  isAnimatedPng,
  MalformedImageError,
  type StrippableFormat,
  stripPrivateMetadata
} from '@/lib/images/strip-metadata'
import { MIN_SHORT_EDGE } from '@/lib/images/util'

/** A 12 MP phone photo's long edge, so phone photos keep every pixel. */
export const MAX_ORIGINAL_EDGE = 4032

export const ORIGINAL_JPEG_QUALITY = 90

export interface NormalizedOriginal {
  bytes: Buffer
  format: ImageFormat
  /** as displayed, after EXIF rotation */
  width: number
  height: number
}

/** The bytes to store for an accepted upload: capped JPEG/PNG, or a stripped animation. */
export async function normalizeOriginal(
  bytes: Buffer,
  { format, width, height }: NormalizedOriginal
): Promise<NormalizedOriginal> {
  const asUploaded = { bytes, format, width, height }
  if (format === 'svg') return asUploaded
  const metadata = await sharp(bytes).metadata()
  const isAnimated =
    (metadata.pages ?? 1) > 1 ||
    (format === 'png' && isAnimatedPng(bytes))
  if (isAnimated) {
    const kept = tryStrip(bytes, format)
    if (kept) return { ...asUploaded, bytes: kept }
    // sharp sees only an APNG's first frame, so one becomes a still
    if (format === 'gif' || format === 'webp') {
      return encodeAnimated(bytes, format, asUploaded)
    }
  }

  const resize = cappedResize(width, height)
  const isTransparent =
    metadata.hasAlpha && !(await sharp(bytes).stats()).isOpaque
  if (isTransparent) {
    const kept = format === 'png' ? tryStrip(bytes, 'png') : undefined
    return kept
      ? { ...asUploaded, bytes: kept }
      : encode(bytes, metadata.space, 'png', resize)
  }

  const encoded = await encode(bytes, metadata.space, 'jpeg', resize)
  const isKeepable =
    !resize &&
    (format === 'jpeg' || format === 'png') &&
    metadata.space !== 'cmyk'
  if (!isKeepable) return encoded
  const kept = tryStrip(bytes, format)
  return kept && kept.length <= encoded.bytes.length
    ? { ...asUploaded, bytes: kept }
    : encoded
}

/** Whether the bytes caused it, so a retry would fail the same way. */
export function isUnreadableImageError(err: unknown) {
  if (err instanceof MalformedImageError) return true
  // libvips loader errors: `VipsJpeg: …`, `jpegload_buffer: …`
  return (
    err instanceof Error &&
    /^Vips\w*:|\w+load(_buffer)?: /m.test(err.message)
  )
}

// the long edge capped, but a panorama's short edge kept at the
// minimum uploads need
function cappedResize(
  width: number,
  height: number
): ResizeOptions | undefined {
  const long = Math.max(width, height)
  if (long <= MAX_ORIGINAL_EDGE) return undefined
  const short = Math.min(width, height)
  const isShortBound =
    (short * MAX_ORIGINAL_EDGE) / long < MIN_SHORT_EDGE
  if (isShortBound && short <= MIN_SHORT_EDGE) return undefined
  const size = isShortBound ? MIN_SHORT_EDGE : MAX_ORIGINAL_EDGE
  const isWidthSet = width >= height !== isShortBound
  return isWidthSet ? { width: size } : { height: size }
}

// a file the parser can't follow is re-encoded instead, which also
// drops its metadata
function tryStrip(bytes: Buffer, format: StrippableFormat) {
  try {
    return stripPrivateMetadata(bytes, format)
  } catch (err) {
    console.warn(
      'Re-encoding an original whose metadata failed to strip:',
      err
    )
    return undefined
  }
}

async function encodeAnimated(
  bytes: Buffer,
  format: 'gif' | 'webp',
  original: NormalizedOriginal
): Promise<NormalizedOriginal> {
  const pipeline = sharp(bytes, { animated: true })
  const data = await (
    format === 'gif'
      ? pipeline.gif()
      : pipeline.webp({ quality: ORIGINAL_JPEG_QUALITY })
  ).toBuffer()
  return { ...original, bytes: data }
}

async function encode(
  bytes: Buffer,
  space: string | undefined,
  format: 'jpeg' | 'png',
  resize: ResizeOptions | undefined
): Promise<NormalizedOriginal> {
  let pipeline = sharp(bytes).autoOrient()
  if (resize) {
    pipeline = pipeline.resize({
      ...resize,
      withoutEnlargement: true
    })
  }
  // a wide-gamut profile stays, so P3 photos aren't clipped to sRGB;
  // CMYK is converted, since browsers show it poorly
  if (space !== 'cmyk') pipeline = pipeline.keepIccProfile()
  const { data, info } =
    format === 'png'
      ? await pipeline
          .png({ compressionLevel: 9 })
          .toBuffer({ resolveWithObject: true })
      : await pipeline
          .removeAlpha()
          .jpeg({
            quality: ORIGINAL_JPEG_QUALITY,
            mozjpeg: true,
            chromaSubsampling: '4:4:4'
          })
          .toBuffer({ resolveWithObject: true })
  return {
    bytes: format === 'jpeg' ? copyKeptExif(bytes, data) : data,
    format,
    width: info.width,
    height: info.height
  }
}
