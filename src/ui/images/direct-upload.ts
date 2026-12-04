import { put } from '@vercel/blob/client'

import { createImageUpload } from '@/lib/images/upload'
import {
  acceptedFormatsText,
  formatMegabytes,
  MAX_UPLOAD_FILE_SIZE,
  MULTIPART_UPLOAD_SIZE
} from '@/lib/images/util'

/**
 * A refusal the admin can act on, with a message to show as-is; any
 * other failure is most likely the connection.
 */
export class ImageUploadError extends Error {
  override name = 'ImageUploadError'
}

/**
 * Uploads a picked file straight to storage, so it never passes
 * through a function. Returns the id the form submits in place of the
 * file; the save action validates and stores it.
 */
export async function uploadImageFile(
  file: File,
  {
    isSvgAllowed = false,
    onProgress,
    signal
  }: {
    isSvgAllowed?: boolean
    /** 0–100 */
    onProgress?: (percentage: number) => void
    signal?: AbortSignal
  } = {}
): Promise<string> {
  const upload = await createImageUpload({ isSvgAllowed })
  if (!upload.ok) {
    throw new ImageUploadError(
      `"${file.name}" couldn't be uploaded: ${upload.message}.`
    )
  }
  const { id, key, token } = upload
  if (signal?.aborted) {
    throw new DOMException('Upload cancelled', 'AbortError')
  }
  try {
    await put(key, file, {
      access: 'public',
      token,
      contentType: file.type,
      multipart: file.size > MULTIPART_UPLOAD_SIZE,
      abortSignal: signal,
      onUploadProgress: ({ percentage }) => onProgress?.(percentage)
    })
  } catch (err) {
    throw refusal(err, file, isSvgAllowed) ?? err
  }
  return id
}

/**
 * Blob's refusals, by message: its error classes aren't exported from
 * the client entry, and the main one pulls in server-only code.
 */
const blobRefusals = {
  contentType: 'Vercel Blob: Content type mismatch',
  tooLarge: 'Vercel Blob: File is too large',
  expired: 'Vercel Blob: Client token has expired'
}

function refusal(err: unknown, file: File, isSvgAllowed: boolean) {
  const message = err instanceof Error ? err.message : ''
  if (message.startsWith(blobRefusals.contentType)) {
    return new ImageUploadError(
      `"${file.name}" isn't a supported image. Choose a ${acceptedFormatsText(isSvgAllowed)}.`,
      { cause: err }
    )
  }
  if (message.startsWith(blobRefusals.tooLarge)) {
    return new ImageUploadError(
      `"${file.name}" is too large. Choose a file under ${formatMegabytes(MAX_UPLOAD_FILE_SIZE)}.`,
      { cause: err }
    )
  }
  if (message.startsWith(blobRefusals.expired)) {
    return new ImageUploadError(
      `"${file.name}" took too long to upload. Choose it again on a faster connection.`,
      { cause: err }
    )
  }
  return undefined
}
