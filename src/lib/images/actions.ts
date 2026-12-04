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
  deleteStagedUpload,
  type UploadedImage,
  uploadFile,
  type UploadOptions
} from '@/lib/images/upload'
import {
  hasStaleVariants,
  IMAGE_CACHE_TAGS,
  imageAspect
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

type InsertState = 'none' | 'sent' | 'done'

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
      const saved = await createImage(image, () => {
        insert = 'sent'
      })
      insert = 'done'
      return saved
    }
  }
}

/**
 * A kept save drops only the staged copy, which a failed one keeps
 * for a resubmit. A failed save's files go too, and its row if it
 * made one, unless its INSERT may still land.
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
  // throws before the files go, so a kept row keeps them
  if (insert === 'done')
    await sql`DELETE FROM images WHERE id = ${id}`
  await deleteImageFile({ id, url, format, variantVersion })
}

const REPLACE_FILE_MESSAGE =
  'To change the picture, remove this image and add a new one.'

const RELOAD_MESSAGE =
  'This page is out of date. Reload it and add the image again.'

/**
 * Stores a newly uploaded file before validation, replacing the
 * form's `uploadId`/`uploadFilename` entries with the stored file's
 * id, url, format and size. Those fields only ever come from an
 * upload, never from the form. An existing image's file never changes,
 * so an upload submitted with an `id` is refused.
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
  onInsertSent?: () => void
) {
  try {
    const { alt, caption, type, title } = toDbRow(image)
    // kept in step with width/height until the column is dropped;
    // parsed so the row reads back through imageSchema
    const aspect = aspectSchema.parse(
      imageAspect({ width: image.width, height: image.height })
    )
    onInsertSent?.()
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
      RETURNING *
    `
    const row = rows[0]
    if (!row) throw new Error('Failed to create image.')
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
