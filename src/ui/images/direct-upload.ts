import { put } from '@vercel/blob/client'

import { createImageUpload } from '@/lib/images/upload'
import { MULTIPART_UPLOAD_SIZE } from '@/lib/images/util'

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
  const { id, key, token } = await createImageUpload({ isSvgAllowed })
  if (signal?.aborted) {
    throw new DOMException('Upload cancelled', 'AbortError')
  }
  await put(key, file, {
    access: 'public',
    token,
    contentType: file.type,
    multipart: file.size > MULTIPART_UPLOAD_SIZE,
    abortSignal: signal,
    onUploadProgress: ({ percentage }) => onProgress?.(percentage)
  })
  return id
}
