'use server'

import { updateTag } from 'next/cache'

import { sql } from '@/lib/db'
import {
  resolveItemId,
  resolveOrderedIds,
  runDeleteAction,
  runFormAction,
  saveItemFromFields
} from '@/lib/form-action'
import {
  fetchImagesByIds,
  fetchRetriedUploadImage
} from '@/lib/images/data'
import { scheduleVariantRefresh } from '@/lib/images/refresh-variants'
import {
  aspectSchema,
  type CreateImage,
  createImageSchema,
  type Image,
  imageSchema,
  storedFileFieldNames
} from '@/lib/images/schemas/db'
import {
  deleteImageFile,
  discardStagedUpload,
  type UploadedImage,
  uploadFile,
  type UploadOptions
} from '@/lib/images/upload'
import {
  hasStaleVariants,
  IMAGE_CACHE_TAGS,
  imageAspect,
  STALE_UPLOAD_AGE_MS
} from '@/lib/images/util'
import {
  MAX_STRING_LENGTH_SHORT,
  uuid
} from '@/lib/schemas/primitives'
import { formatDbResponseForClient } from '@/lib/util'

/**
 * Images are embedded directly into these parents' cached fetches via
 * build_image_json, so saving/deleting one must invalidate those caches too,
 * not just the images list.
 */
function invalidateImageTags() {
  for (const tag of IMAGE_CACHE_TAGS) updateTag(tag)
}

export async function editImage(formData: FormData, id?: string) {
  return runFormAction({
    formData,
    schema: createImageSchema,
    itemType: 'images',
    prepare: (data) => uploadNewFile(data, id),
    invalidate: invalidateImageTags,
    save: (image) =>
      id ? updateImage(image, id) : createImage(image)
  })
}

const REPLACE_FILE_MESSAGE =
  'To change the picture, remove this image and add a new one.'

const RELOAD_MESSAGE =
  'This page is out of date. Reload it and add the image again'

const STILL_UPLOADING_MESSAGE =
  "An image didn't finish uploading. Wait for it, then save again"

const UPLOAD_EXPIRED_MESSAGE =
  'This upload is too old to save again. Remove the image and add it again'

/**
 * Stores a newly uploaded file before validation, replacing the
 * form's `uploadId`/`uploadFilename` entries with the stored file's
 * id, url, format and size. Those fields only ever come from an
 * upload, never from the form. An existing image's file never changes,
 * so an upload submitted with an `id` is refused.
 *
 * The form keeps submitting the same `uploadId` until a save goes
 * through, so a retry may find this upload's row already inserted by
 * an earlier save that failed afterwards (a parent item's validation,
 * a sibling image): its stored file is reused, and `createImage`
 * updates the row's details instead of inserting. Only a row created
 * within `STALE_UPLOAD_AGE_MS` is reused, so a stale or replayed id
 * can't rewrite an older image.
 */
async function uploadNewFile(
  data: Record<string, unknown>,
  id?: string,
  options?: UploadOptions
) {
  delete data.id
  for (const field of storedFileFieldNames) delete data[field]

  const uploadId = data.uploadId
  const filename = data.uploadFilename
  // a page loaded before direct upload still posts the file itself
  const legacyFile = data.file
  delete data.uploadId
  delete data.uploadFilename
  delete data.file
  if (typeof uploadId !== 'string' || !uploadId) {
    if (legacyFile instanceof File && legacyFile.size > 0) {
      throw new Error(RELOAD_MESSAGE)
    }
    // a file was picked but its upload hadn't returned an id
    if (typeof filename === 'string' && filename) {
      throw new Error(STILL_UPLOADING_MESSAGE)
    }
    return data
  }

  if (id) throw new Error(REPLACE_FILE_MESSAGE)

  const saved = await fetchUploadedImage(uploadId)
  if (saved) return { ...data, ...saved }

  let uploaded: UploadedImage
  try {
    uploaded = await uploadFile(
      {
        uploadId,
        filename:
          typeof filename === 'string' && filename
            ? filename.slice(0, MAX_STRING_LENGTH_SHORT)
            : 'image'
      },
      options
    )
  } catch (cause) {
    throw new Error('Failed to upload file.', { cause })
  }
  return { ...data, ...uploaded }
}

/** The stored file fields of an upload whose row a failed save kept. */
async function fetchUploadedImage(
  uploadId: string
): Promise<UploadedImage | undefined> {
  if (!uuid.safeParse(uploadId).success) return undefined
  const image = await fetchRetriedUploadImage(uploadId.toLowerCase())
  if (!image?.format) return undefined
  return {
    id: image.id,
    format: image.format,
    width: image.width!,
    height: image.height!,
    originalFilename: image.originalFilename ?? '',
    contentHash: image.contentHash ?? '',
    url: image.url,
    blurDataUrl: image.blurDataUrl,
    variantVersion: image.variantVersion
  }
}

/**
 * Creates or updates from raw (unnormalized) field data, ie an
 * indexed group pulled out of another domain's form submission. A
 * new image's file is uploaded by `uploadNewFile`; an existing image
 * only changes its details.
 */
export async function saveImageFromFields(
  fields: Record<string, unknown>,
  id?: string,
  options?: UploadOptions
): Promise<Image> {
  return saveItemFromFields({
    id,
    fields,
    schema: createImageSchema,
    itemType: 'images',
    prepare: (data) => uploadNewFile(data, id, options),
    create: createImage,
    update: updateImage
  })
}

/**
 * Resolves a reorderable multi-image picker's submitted entries (mix of
 * existing selections, inline edits of attached images, and pending
 * inline creations, in the user's chosen order — see
 * `extractIndexedGroups`) into a cover id + the rest, for domains that
 * treat the first image in the list as the cover. Position, not kind,
 * determines the cover: a newly-created image placed first becomes the
 * cover just as an existing selection would.
 */
export async function resolveOrderedImageIds(
  data: Record<string, unknown>,
  name = 'images'
): Promise<{ coverImageId: string | undefined; imageIds: string[] }> {
  const resolvedIds = await resolveOrderedIds(
    data,
    name,
    saveImageFromFields
  )
  const [coverImageId, ...imageIds] = resolvedIds
  return { coverImageId, imageIds }
}

/**
 * Resolves a single-image picker's submission into an image id, see
 * `resolveItemId`. Defaults to `coverImageId`.
 */
export async function resolveCoverImageId(
  data: Record<string, unknown>,
  idField = 'coverImageId',
  options?: UploadOptions
): Promise<string | undefined> {
  return resolveItemId(data, idField, (fields, id) =>
    saveImageFromFields(fields, id, options)
  )
}

export async function deleteImage(image: Image) {
  return runDeleteAction<Image>({
    itemType: 'images',
    invalidate: invalidateImageTags,
    del: async () => {
      const [res] = await sql`
        DELETE FROM images as i
        WHERE id = ${image.id}
        RETURNING i.id, i.url, i.format, i.variant_version
      `
      if (!res?.url) {
        return {
          ok: false,
          message: 'Failed to delete image: Image not found.'
        }
      }
      await deleteImageFile({
        id: res.id,
        url: res.url,
        format: res.format,
        variantVersion: res.variant_version
      })
    }
  })
}

async function createImage(image: CreateImage) {
  try {
    const { alt, caption, type, title } = toDbRow(image)
    // kept in step with width/height until the column is dropped;
    // parsed so the row reads back through imageSchema
    const aspect = aspectSchema.parse(
      imageAspect({ width: image.width, height: image.height })
    )
    const rows = await sql`
      INSERT INTO images (
        id,
        alt,
        aspect,
        caption,
        type,
        title,
        url,
        format,
        width,
        height,
        original_filename,
        content_hash,
        blur_data_url,
        variant_version,
        created_at
      ) VALUES (
        COALESCE(${image.id ?? null}::uuid, uuid_generate_v4()),
        ${alt},
        ${aspect},
        ${caption},
        ${type},
        ${title},
        ${image.url},
        ${image.format ?? null},
        ${image.width ?? null},
        ${image.height ?? null},
        ${image.originalFilename ?? null},
        ${image.contentHash ?? null},
        ${image.blurDataUrl ?? null},
        ${image.variantVersion ?? null},
        current_timestamp
      )
      -- a retried save of an upload whose row an earlier, failed save
      -- inserted; the file fields never change. Not an older row: a
      -- stale or replayed upload id must not rewrite another image
      ON CONFLICT (id) DO UPDATE SET
        alt = EXCLUDED.alt,
        caption = EXCLUDED.caption,
        type = EXCLUDED.type,
        title = EXCLUDED.title,
        updated_at = current_timestamp
      WHERE images.created_at > LOCALTIMESTAMP
        - make_interval(secs => ${STALE_UPLOAD_AGE_MS / 1000})
      RETURNING *
    `
    const row = rows[0]
    // only a conflict the WHERE refused returns no row
    if (!row) throw new Error(UPLOAD_EXPIRED_MESSAGE)
    // the row holds the upload now, so the staged copy can go
    if (image.id) await discardStagedUpload(image.id)
    return formatDbResponseForClient(row, imageSchema)
  } catch (cause) {
    throw new Error('Failed to create image.', { cause })
  }
}

async function updateImage(image: CreateImage, id: string) {
  const [existingImage] = await fetchImagesByIds([id])
  try {
    // the file, and so url, format and size, never change after upload
    const { alt, caption, type, title } = toDbRow(
      image,
      existingImage
    )
    const rows = await sql`
      UPDATE images
      SET
        alt = ${alt},
        caption = ${caption},
        type = ${type},
        title = ${title},
        updated_at = current_timestamp
      WHERE id = ${id}
      RETURNING *
    `
    const row = rows[0]
    if (!row) throw new Error('Failed to update image.')
    if (existingImage?.format && hasStaleVariants(existingImage)) {
      scheduleVariantRefresh({ id, format: existingImage.format })
    }
    return formatDbResponseForClient(row, imageSchema)
  } catch (cause) {
    throw new Error('Failed to update image.', { cause })
  }
}

function toDbRow(image: CreateImage, existing?: Image) {
  const imageToSave = {
    ...existing,
    ...image
  }

  return {
    alt: imageToSave.alt ?? null,
    caption: imageToSave.caption ?? null,
    type: imageToSave.type ?? null,
    title: imageToSave.title ?? null
  }
}
