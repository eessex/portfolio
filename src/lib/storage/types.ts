/**
 * The file store (Vercel Blob). Files are named by key, e.g.
 * `images/{id}.jpg`.
 */
export interface StorageAdapter {
  provider: 'blob'
  /**
   * Writes a new file. Never replaces one, since keys are unique per
   * file, unless `isOverwriteAllowed`: a variant can be regenerated,
   * and a resubmitted upload stored again.
   */
  put(
    key: string,
    body: Buffer,
    contentType: string,
    options?: { isOverwriteAllowed?: boolean }
  ): Promise<void>
  /** A file's bytes; `undefined` when there's none at the key. */
  read(
    key: string,
    options?: { maxBytes?: number }
  ): Promise<Buffer | undefined>
  delete(key: string): Promise<void>
  /** Every key under a prefix, optionally only files uploaded before a date. */
  list(
    prefix: string,
    options?: { uploadedBefore?: Date }
  ): AsyncIterable<string>
  publicUrl(key: string): string
  /**
   * A token the browser uploads one file to `key` with, so the bytes
   * skip the function body cap. Never overwrites.
   */
  createClientUploadToken(
    key: string,
    options: {
      maxBytes: number
      contentTypes: string[]
      validUntil: number
    }
  ): Promise<string>
}

/** Over the size a read allows; the download stops there. */
export class StoredFileTooLargeError extends Error {
  constructor(public size: number) {
    super('Stored file is too large')
  }
}
