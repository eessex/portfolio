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
import { fetchImagesByIds } from '@/lib/images/data'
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
  deleteOrphanedOriginal,
  deleteStagedUpload,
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
import { onSaveOutcome, withSaveScope } from '@/lib/save-scope'
import { MAX_STRING_LENGTH_SHORT } from '@/lib/schemas/primitives'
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
  const upload = trackUpload(id)
  return runFormAction({
    formData,
    schema: createImageSchema,
    itemType: 'images',
    prepare: upload.prepare,
    invalidate: invalidateImageTags,
    save: (image) =>
      id ? updateImage(image, id) : upload.create(image)
  })
}

type InsertState = 'none' | 'sent' | 'inserted' | 'updated'

/** Settles a new image's upload with the enclosing save's outcome. */
function trackUpload(id?: string, options?: UploadOptions) {
  let insert: InsertState = 'none'
  return {
    prepare: async (data: Record<string, unknown>) => {
      const prepared = await uploadNewFile(data, id, options)
      const { uploaded } = prepared
      if (uploaded) {
        onSaveOutcome((isCommitted) =>
          settleUpload(uploaded, isCommitted, insert)
        )
      }
      return prepared.data
    },
    create: async (image: CreateImage) => {
      const saved = await createImage(image, (state) => {
        insert = state
      })
      // the row keeps its own file, so this upload's goes
      if (
        insert === 'updated' &&
        image.id &&
        image.format &&
        saved.format &&
        saved.format !== image.format
      ) {
        await deleteOrphanedOriginal(image.id, image.format)
      }
      return saved
    }
  }
}

/**
 * A kept save drops only the staged copy, which a failed one keeps
 * for a resubmit. A failed save's files go too, and its row if it
 * made one, unless its INSERT may still land or a row from an
 * earlier save uses them.
 */
async function settleUpload(
  uploaded: UploadedImage,
  isCommitted: boolean,
  insert: InsertState
) {
  const { id, url, format, variantVersion } = uploaded
  if (isCommitted) return deleteStagedUpload(id)
  if (insert === 'sent') {
    console.warn('Kept files of an unconfirmed image insert:', id)
    return
  }
  // a resubmit of an upload an earlier save kept
  if (insert === 'updated') return
  // throws before the files go, so a kept row keeps them
  if (insert === 'inserted') {
    await sql`DELETE FROM images WHERE id = ${id}`
  } else {
    const [existing] =
      await sql`SELECT 1 FROM images WHERE id = ${id}`
    if (existing) return
  }
  await deleteImageFile({ id, url, format, variantVersion })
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
 * through; a retry stores the staged copy again (`trackUpload` keeps
 * it until a save is kept).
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
    return { data }
  }

  if (id) throw new Error(REPLACE_FILE_MESSAGE)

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
  return { data: { ...data, ...uploaded }, uploaded }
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
  const upload = trackUpload(id, options)
  return withSaveScope(() =>
    saveItemFromFields({
      id,
      fields,
      schema: createImageSchema,
      itemType: 'images',
      prepare: upload.prepare,
      create: upload.create,
      update: updateImage
    })
  )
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

async function createImage(
  image: CreateImage,
  onInsert?: (state: Exclude<InsertState, 'none'>) => void
) {
  try {
    const { alt, caption, type, title } = toDbRow(image)
    // kept in step with width/height until the column is dropped;
    // parsed so the row reads back through imageSchema
    const aspect = aspectSchema.parse(
      imageAspect({ width: image.width, height: image.height })
    )
    onInsert?.('sent')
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
      -- a retry after an unconfirmed INSERT that landed (see
      -- settleUpload); the file fields never change. Not an older
      -- row: a stale or replayed upload id must not rewrite it
      ON CONFLICT (id) DO UPDATE SET
        alt = EXCLUDED.alt,
        caption = EXCLUDED.caption,
        type = EXCLUDED.type,
        title = EXCLUDED.title,
        updated_at = current_timestamp
      WHERE images.created_at > LOCALTIMESTAMP
        - make_interval(secs => ${STALE_UPLOAD_AGE_MS / 1000})
      RETURNING *, (xmax = 0) AS is_inserted
    `
    const row = rows[0]
    // only a conflict the WHERE refused returns no row
    if (!row) throw new Error(UPLOAD_EXPIRED_MESSAGE)
    const { is_inserted: isInserted, ...saved } = row
    onInsert?.(isInserted ? 'inserted' : 'updated')
    return formatDbResponseForClient(saved, imageSchema)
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
