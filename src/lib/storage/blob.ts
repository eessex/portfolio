import { BlobNotFoundError, del, head, list, put } from '@vercel/blob'
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client'

import { publicUrl, STORAGE_CACHE_MAX_AGE } from '@/lib/storage/keys'
import {
  type StorageAdapter,
  StoredFileTooLargeError
} from '@/lib/storage/types'

/**
 * Vercel Blob, read-write through BLOB_READ_WRITE_TOKEN. Server-only,
 * deliberately not a `'use server'` module.
 */
export function createBlobAdapter(): StorageAdapter {
  const token = process.env.BLOB_READ_WRITE_TOKEN
  if (!token) {
    throw new Error('Blob storage needs BLOB_READ_WRITE_TOKEN')
  }

  return {
    provider: 'blob',

    async put(key, body, contentType, options) {
      const blob = await put(key, body, {
        access: 'public',
        contentType,
        // URLs are derived from the key, so it must be stored as given
        addRandomSuffix: false,
        // a key names one file forever
        allowOverwrite: options?.isOverwriteAllowed ?? false,
        cacheControlMaxAge: STORAGE_CACHE_MAX_AGE
      })
      const expected = publicUrl(key)
      if (blob.url !== expected) {
        console.warn('Blob URL differs from the derived one:', {
          stored: blob.url,
          derived: expected
        })
      }
    },

    async read(key, options) {
      // the API, not the CDN, says whether it exists: the CDN can
      // still serve a deleted file, e.g. a used-up staged upload
      let blob
      try {
        blob = await head(key)
      } catch (err) {
        if (err instanceof BlobNotFoundError) return undefined
        throw err
      }
      const maxBytes = options?.maxBytes
      if (maxBytes && blob.size > maxBytes) {
        throw new StoredFileTooLargeError(blob.size)
      }
      // no-store: a just-written file must not come from a cache
      const res = await fetch(blob.url, { cache: 'no-store' })
      if (res.status === 404) {
        await res.body?.cancel()
        return undefined
      }
      if (!res.ok) {
        await res.body?.cancel()
        throw new Error(`Failed to read ${key}: ${res.status}`)
      }
      if (!maxBytes) return Buffer.from(await res.arrayBuffer())
      const declared = Number(res.headers.get('content-length'))
      if (declared > maxBytes) {
        await res.body?.cancel()
        throw new StoredFileTooLargeError(declared)
      }
      return readCapped(res, maxBytes)
    },

    async delete(keys) {
      if (Array.isArray(keys) && !keys.length) return
      await del(keys)
    },

    async *list(prefix, options) {
      const before = options?.uploadedBefore?.getTime()
      let cursor: string | undefined
      do {
        const res = await list({ prefix, cursor })
        for (const { pathname, uploadedAt } of res.blobs) {
          if (before === undefined || uploadedAt.getTime() < before) {
            yield pathname
          }
        }
        cursor = res.hasMore ? res.cursor : undefined
      } while (cursor)
    },

    publicUrl: (key) => publicUrl(key),

    createClientUploadToken(key, options) {
      return generateClientTokenFromReadWriteToken({
        token,
        pathname: key,
        maximumSizeInBytes: options.maxBytes,
        allowedContentTypes: options.contentTypes,
        validUntil: options.validUntil,
        addRandomSuffix: false,
        allowOverwrite: false
      })
    }
  }
}

/** The body, stopping as soon as it passes `maxBytes`. */
async function readCapped(res: Response, maxBytes: number) {
  if (!res.body) return Buffer.alloc(0)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    const { value } = chunk
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw new StoredFileTooLargeError(size)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks, size)
}
