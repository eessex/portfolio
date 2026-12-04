'use server'

import { createHash } from 'node:crypto'

import { after } from 'next/server'
import sharp, { type Metadata } from 'sharp'

import { assertAuthed, requireAuth } from '@/lib/auth/guard'
import {
  isUnreadableImageError,
  type NormalizedOriginal,
  normalizeOriginal
} from '@/lib/images/normalize'
import { sanitizeSvg } from '@/lib/images/sanitize-svg'
import type { ImageFormat } from '@/lib/images/schemas/db'
import {
  acceptedFormatsText,
  acceptedImageTypes,
  animationTooLargeMessage,
  badAspectMessage,
  formatMegabytes,
  MAX_ANIMATION_PIXELS,
  MAX_ASPECT,
  MAX_INPUT_PIXELS,
  MAX_UPLOAD_FILE_SIZE,
  MIN_ASPECT,
  MIN_SHORT_EDGE,
  STALE_UPLOAD_AGE_MS,
  tooManyPixelsMessage,
  tooSmallMessage,
  UPLOAD_TOKEN_TTL_MS,
  uploadFormats,
  VARIANT_VERSIONS,
  variantWidths
} from '@/lib/images/util'
import {
  generateImageVariants,
  type ImageVariants
} from '@/lib/images/variants'
import { uuid } from '@/lib/schemas/primitives'
import { storageAdapter } from '@/lib/storage'
import {
  blobHostname,
  IMAGE_UPLOAD_PATH_PREFIX,
  imageKey,
  imageUploadKey,
  imageVariantKey,
  keyFromUrl
} from '@/lib/storage/keys'
import { StoredFileTooLargeError } from '@/lib/storage/types'

/**
 * Real format and size from the bytes, not the name or MIME type.
 * Throws a user-facing message for anything the spec refuses. An SVG
 * is sanitized first; `normalizeOriginal` then makes the stored bytes.
 */
async function readImage(
  bytes: Buffer,
  name: string,
  isSvgAllowed: boolean
) {
  let metadata = await readMetadata(bytes)
  if (metadata.format === 'svg') {
    if (!isSvgAllowed) {
      throw new Error(unsupportedFormatMessage('svg', isSvgAllowed))
    }
    bytes = await sanitizeSvg(bytes)
    metadata = await readMetadata(bytes)
    return { ...readSvg(metadata, name), bytes }
  }

  const { format, pageHeight, pages = 1 } = metadata
  // the size as displayed, after EXIF rotation
  const { width, height } = metadata.autoOrient
  const upload = format ? uploadFormats[format] : undefined
  if (!upload) {
    throw new Error(unsupportedFormatMessage(format, isSvgAllowed))
  }
  // one frame's height; sharp gives the whole strip only when opened `animated`
  const frameHeight = pageHeight ?? height
  if (Math.min(width, frameHeight) < MIN_SHORT_EDGE) {
    throw new Error(tooSmallMessage(name))
  }
  if (width * frameHeight > MAX_INPUT_PIXELS) {
    throw new Error(tooManyPixelsMessage(name))
  }
  const aspect = width / frameHeight
  if (aspect < MIN_ASPECT || aspect > MAX_ASPECT) {
    throw new Error(badAspectMessage(name))
  }
  if (width * frameHeight * pages > MAX_ANIMATION_PIXELS) {
    throw new Error(animationTooLargeMessage(name))
  }
  return {
    ...upload,
    format: format as ImageFormat,
    width,
    height: frameHeight,
    bytes
  }
}

function unsupportedFormatMessage(
  format: string | undefined,
  isSvgAllowed: boolean
) {
  return `Unsupported image format${format ? ` (${format})` : ''}; use ${acceptedFormatsText(isSvgAllowed)}`
}

async function readMetadata(bytes: Buffer) {
  try {
    return await sharp(bytes).metadata()
  } catch {
    throw new Error('File is not a readable image')
  }
}

// vectors scale, so only the shape is checked, not pixel counts
function readSvg({ width, height }: Metadata, name: string) {
  if (!width || !height) {
    throw new Error(
      `"${name}" has no size; give its <svg> a viewBox or width and height`
    )
  }
  const aspect = width / height
  if (aspect < MIN_ASPECT || aspect > MAX_ASPECT) {
    throw new Error(badAspectMessage(name))
  }
  return {
    ...uploadFormats.svg!,
    format: 'svg' as const,
    width,
    height
  }
}

export interface UploadedImage {
  id: string
  format: ImageFormat
  width: number
  height: number
  originalFilename: string
  contentHash: string
  url: string
  blurDataUrl?: string
  variantVersion?: number
}

export interface UploadOptions {
  /** Only the site icon and logo pickers take an SVG */
  isSvgAllowed?: boolean
}

/** A browser upload the save action picks up: see `createImageUpload`. */
export interface StagedUpload {
  uploadId: string
  filename: string
}

const UPLOAD_NOT_FOUND_MESSAGE =
  'The uploaded file is no longer available; add the image again'

/**
 * Issues an image id and a token for the browser to upload its file to
 * `uploads/{id}`, so the bytes never pass through a function. The
 * token caps the size and types; the save re-checks the file anyway.
 * A signed-out caller gets a message back rather than a throw, since
 * production hides a thrown action's message.
 */
export async function createImageUpload({
  isSvgAllowed = false
}: UploadOptions = {}): Promise<
  | { ok: true; id: string; key: string; token: string }
  | { ok: false; message: string }
> {
  const denied = await requireAuth()
  if (denied) {
    return {
      ok: false,
      message: denied.message ?? 'You must be signed in to upload'
    }
  }

  const id = crypto.randomUUID()
  const key = imageUploadKey(id)
  const storage = storageAdapter()
  const token = await storage.createClientUploadToken(key, {
    maxBytes: MAX_UPLOAD_FILE_SIZE,
    contentTypes: acceptedImageTypes(isSvgAllowed),
    validUntil: Date.now() + UPLOAD_TOKEN_TTL_MS
  })
  after(sweepStaleUploads)
  return { ok: true, id, key, token }
}

const SWEEP_INTERVAL_MS = 10 * 60 * 1000
// keys per delete request
const SWEEP_BATCH_SIZE = 100
let lastSweepAt = 0
let isSweeping = false

/** Deletes uploads no save picked up (a removed draft, a closed tab). */
async function sweepStaleUploads() {
  const now = Date.now()
  if (isSweeping || now - lastSweepAt < SWEEP_INTERVAL_MS) return
  isSweeping = true
  try {
    const storage = storageAdapter()
    let count = 0
    let batch: string[] = []
    for await (const key of storage.list(
      `${IMAGE_UPLOAD_PATH_PREFIX}/`,
      { uploadedBefore: new Date(now - STALE_UPLOAD_AGE_MS) }
    )) {
      batch.push(key)
      if (batch.length >= SWEEP_BATCH_SIZE) {
        await storage.delete(batch)
        count += batch.length
        batch = []
      }
    }
    await storage.delete(batch)
    count += batch.length
    if (count) console.info('Deleted stale uploads:', { count })
    // only on success, so a failed sweep is retried by the next upload
    lastSweepAt = now
  } catch (err) {
    console.error('Error deleting stale uploads:', err)
  } finally {
    isSweeping = false
  }
}

/** A staged file that will never be accepted, so it isn't kept. */
class RefusedUploadError extends Error {}

/**
 * Validates a browser upload and writes the original to
 * `images/{id}.{ext}` under the id `createImageUpload` issued, so
 * every file derives from it. The row is inserted with this id
 * afterwards (see `createImage`). Only a refused file's staged copy
 * is deleted here; otherwise it stays for a resubmit until the save
 * settles (`deleteStagedUpload`) or the sweep removes it.
 */
export async function uploadFile(
  { uploadId, filename }: StagedUpload,
  { isSvgAllowed = false }: UploadOptions = {}
): Promise<UploadedImage> {
  await assertAuthed()

  if (!uuid.safeParse(uploadId).success) {
    throw new Error(UPLOAD_NOT_FOUND_MESSAGE)
  }
  const id = uploadId.toLowerCase()
  const uploadKey = imageUploadKey(id)
  try {
    return await storeUpload(id, uploadKey, filename, isSvgAllowed)
  } catch (err) {
    if (err instanceof RefusedUploadError) {
      await deleteStaged(uploadKey)
    } else {
      console.error(
        'Error storing upload, kept staged:',
        uploadKey,
        err
      )
    }
    throw err
  }
}

/** Deletes a stored upload's staged copy once its image is saved. */
export async function deleteStagedUpload(id: string) {
  await assertAuthed()
  if (!uuid.safeParse(id).success) return
  await deleteStaged(imageUploadKey(id.toLowerCase()))
}

async function deleteStaged(uploadKey: string) {
  try {
    await storageAdapter().delete(uploadKey)
  } catch (err) {
    console.error('Error deleting staged upload:', uploadKey, err)
  }
}

async function storeUpload(
  id: string,
  uploadKey: string,
  filename: string,
  isSvgAllowed: boolean
): Promise<UploadedImage> {
  const storage = storageAdapter()
  const startedAt = performance.now()
  let staged: Buffer | undefined
  try {
    staged = await storage.read(uploadKey, {
      maxBytes: MAX_UPLOAD_FILE_SIZE
    })
  } catch (err) {
    if (!(err instanceof StoredFileTooLargeError)) throw err
    console.warn('Refused image upload:', {
      id,
      size: err.size,
      reason: 'too large'
    })
    throw new RefusedUploadError(
      `"${filename}" is too large. Choose a file under ${formatMegabytes(MAX_UPLOAD_FILE_SIZE)}`
    )
  }
  if (!staged) {
    console.warn('Refused image upload:', { id, reason: 'not found' })
    throw new RefusedUploadError(UPLOAD_NOT_FOUND_MESSAGE)
  }
  const fetchedAt = performance.now()

  let image: Awaited<ReturnType<typeof readImage>>
  try {
    image = await readImage(staged, filename, isSvgAllowed)
  } catch (err) {
    console.warn('Refused image upload:', {
      id,
      size: staged.length,
      reason: (err as Error).message
    })
    // the bytes decide it, so a retry would be refused the same way
    throw new RefusedUploadError((err as Error).message, {
      cause: err
    })
  }
  const readAt = performance.now()

  let stored: NormalizedOriginal
  try {
    stored = await normalizeOriginal(image.bytes, image)
  } catch (err) {
    // a memory or CPU limit may pass on a retry, so the staged copy stays
    if (!isUnreadableImageError(err)) {
      throw new Error(
        `"${filename}" couldn't be processed. Try saving again`,
        { cause: err }
      )
    }
    console.warn('Refused image upload:', {
      id,
      size: staged.length,
      reason: 'normalize failed'
    })
    throw new RefusedUploadError(
      `"${filename}" couldn't be processed. Try saving it again as a JPEG or PNG`,
      { cause: err }
    )
  }
  const { bytes } = stored
  const key = imageKey(id, stored.format)
  const normalizedAt = performance.now()

  // normalizing is deterministic, so a resubmit stores the same file
  await storage.put(
    key,
    bytes,
    uploadFormats[stored.format]!.contentType,
    {
      isOverwriteAllowed: true
    }
  )
  const putAt = performance.now()

  // without variants the image is served through the optimizer until
  // the backfill writes them, so a failure here doesn't fail the save
  let variants: ImageVariants | undefined
  if (stored.format !== 'svg') {
    try {
      variants = await generateImageVariants(id, bytes)
    } catch (err) {
      console.error('Error writing image variants:', key, err)
    }
  }

  console.info('Uploaded image:', {
    key,
    provider: storage.provider,
    uploadedSize: staged.length,
    storedSize: bytes.length,
    width: stored.width,
    height: stored.height,
    fetchMs: Math.round(fetchedAt - startedAt),
    readMs: Math.round(readAt - fetchedAt),
    normalizeMs: Math.round(normalizedAt - readAt),
    putMs: Math.round(putAt - normalizedAt),
    variantsMs: Math.round(performance.now() - putAt)
  })
  return {
    // first, so the measured size below wins
    ...variants,
    id,
    format: stored.format,
    width: stored.width,
    height: stored.height,
    originalFilename: filename,
    contentHash: createHash('sha256').update(bytes).digest('hex'),
    url: storage.publicUrl(key)
  }
}

/**
 * Removes an image's original and its variants. Rows saved before the
 * Stage 3 copy have no format; their file is found from the stored
 * url, and only when it lives on the active provider. Storage errors
 * are logged, not thrown.
 */
/**
 * Deletes an original no row points at: a resubmit stored under a
 * format other than its row's, which code before normalizing wrote.
 */
export async function deleteOrphanedOriginal(
  id: string,
  format: ImageFormat
) {
  await assertAuthed()
  if (!uuid.safeParse(id).success || !uploadFormats[format]) return
  const key = imageKey(id.toLowerCase(), format)
  try {
    await storageAdapter().delete(key)
    console.info('Deleted orphaned image original:', key)
  } catch (err) {
    console.error('Error deleting orphaned image original:', key, err)
  }
}

export async function deleteImageFile(image: {
  id: string
  url: string
  format?: string | null
  variantVersion?: number | null
}) {
  await assertAuthed()

  try {
    const storage = storageAdapter()
    let key: string
    if (image.format) {
      key = imageKey(image.id, image.format)
    } else {
      if (new URL(image.url).hostname !== blobHostname()) {
        console.warn(
          'Image file is not on active storage:',
          image.url
        )
        return
      }
      key = keyFromUrl(image.url)
    }
    await storage.delete(key)
    console.info('Deleted image file:', key)
    if (image.format) {
      // every version: a refresh leaves older ones, and a failed
      // upload may have written the current one unrecorded
      const versions = new Set(VARIANT_VERSIONS)
      if (image.variantVersion) versions.add(image.variantVersion)
      await storage.delete(
        [...versions].flatMap((version) =>
          variantWidths(version).map((width) =>
            imageVariantKey(image.id, width, version)
          )
        )
      )
    }
  } catch (err) {
    console.error('Error deleting image file:', err)
  }
}
