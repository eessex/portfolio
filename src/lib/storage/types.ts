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
  /**
   * A file's bytes; `undefined` when there's none at the key. Over
   * `maxBytes` throws `StoredFileTooLargeError`, checked against the
   * bytes received, not only the declared size.
   */
  read(
    key: string,
    options?: { maxBytes?: number }
  ): Promise<Buffer | undefined>
  /** Deletes one file, or several in one request. */
  delete(keys: string | string[]): Promise<void>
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

/**
 * Over the size a read allows. `size` is the declared size, or what
 * had arrived when the read stopped.
 */
export class StoredFileTooLargeError extends Error {
  constructor(public size: number) {
    super('Stored file is too large')
  }
}
