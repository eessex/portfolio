/** @jest-environment node */
import { BlobNotFoundError, del, head, list } from '@vercel/blob'
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client'

import { createBlobAdapter } from '@/lib/storage/blob'
import { StoredFileTooLargeError } from '@/lib/storage/types'

jest.mock('@vercel/blob', () => ({
  ...jest.requireActual('@vercel/blob'),
  del: jest.fn(),
  head: jest.fn(),
  list: jest.fn(),
  put: jest.fn()
}))
jest.mock('@vercel/blob/client', () => ({
  generateClientTokenFromReadWriteToken: jest.fn(
    async () => 'client-token'
  )
}))

const delMock = jest.mocked(del)
const headMock = jest.mocked(head)
const listMock = jest.mocked(list)
const fetchMock = jest.spyOn(global, 'fetch')

const originalEnv = process.env
beforeEach(() => {
  process.env = {
    ...originalEnv,
    BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_store_secret'
  }
  delMock.mockReset()
  headMock.mockReset()
  fetchMock.mockReset()
})
afterEach(() => {
  process.env = originalEnv
})

describe('read', () => {
  const url = 'https://store.public.blob.vercel-storage.com/uploads/a'
  const blobAt = (size = 3) =>
    ({ url, size }) as Awaited<ReturnType<typeof head>>

  beforeEach(() => {
    headMock.mockResolvedValue(blobAt())
  })

  it("returns a file's bytes", async () => {
    fetchMock.mockResolvedValueOnce(new Response('abc'))

    const bytes = await createBlobAdapter().read('uploads/a')

    expect(bytes?.toString()).toBe('abc')
    expect(headMock).toHaveBeenCalledWith('uploads/a')
    expect(fetchMock).toHaveBeenCalledWith(url, { cache: 'no-store' })
  })

  it('returns undefined when the API has no file at the key', async () => {
    headMock.mockRejectedValueOnce(new BlobNotFoundError())

    await expect(
      createBlobAdapter().read('uploads/a')
    ).resolves.toBeUndefined()
    // the CDN may still serve a deleted file
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns undefined when the file goes before the download', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('Not found', { status: 404 })
    )

    await expect(
      createBlobAdapter().read('uploads/a')
    ).resolves.toBeUndefined()
  })

  it('throws on another failed lookup', async () => {
    headMock.mockRejectedValueOnce(new Error('Blob API down'))

    await expect(
      createBlobAdapter().read('uploads/a')
    ).rejects.toThrow('Blob API down')
  })

  it('refuses a file the API sizes over maxBytes without downloading it', async () => {
    headMock.mockResolvedValueOnce(blobAt(11))

    await expect(
      createBlobAdapter().read('uploads/a', { maxBytes: 10 })
    ).rejects.toEqual(new StoredFileTooLargeError(11))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('throws on another failed response', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }))

    await expect(
      createBlobAdapter().read('uploads/a')
    ).rejects.toThrow('Failed to read uploads/a: 503')
  })

  it('refuses a file declared over maxBytes', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('0123456789a', {
        headers: { 'content-length': '11' }
      })
    )

    await expect(
      createBlobAdapter().read('uploads/a', { maxBytes: 10 })
    ).rejects.toEqual(new StoredFileTooLargeError(11))
  })

  it('refuses a body over maxBytes whatever its declared size', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('0123456789a', {
        headers: { 'content-length': '3' }
      })
    )

    await expect(
      createBlobAdapter().read('uploads/a', { maxBytes: 10 })
    ).rejects.toBeInstanceOf(StoredFileTooLargeError)
  })

  it('stops an endless body once past maxBytes', async () => {
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(8))
      }
    })
    fetchMock.mockResolvedValueOnce(new Response(body))

    await expect(
      createBlobAdapter().read('uploads/a', { maxBytes: 10 })
    ).rejects.toBeInstanceOf(StoredFileTooLargeError)
  })

  it('reads a body within maxBytes', async () => {
    fetchMock.mockResolvedValueOnce(new Response('0123456789'))

    const bytes = await createBlobAdapter().read('uploads/a', {
      maxBytes: 10
    })

    expect(bytes?.toString()).toBe('0123456789')
  })
})

describe('delete', () => {
  it('deletes several files in one request', async () => {
    await createBlobAdapter().delete(['uploads/a', 'uploads/b'])
    expect(delMock).toHaveBeenCalledWith(['uploads/a', 'uploads/b'])
  })

  it('makes no request for an empty batch', async () => {
    await createBlobAdapter().delete([])
    expect(delMock).not.toHaveBeenCalled()
  })
})

describe('list', () => {
  it('keeps only files uploaded before a date', async () => {
    listMock.mockResolvedValueOnce({
      blobs: [
        {
          pathname: 'uploads/old',
          uploadedAt: new Date('2026-01-01')
        },
        {
          pathname: 'uploads/new',
          uploadedAt: new Date('2026-01-03')
        }
      ],
      hasMore: false
    } as unknown as Awaited<ReturnType<typeof list>>)

    const keys: string[] = []
    for await (const key of createBlobAdapter().list('uploads/', {
      uploadedBefore: new Date('2026-01-02')
    })) {
      keys.push(key)
    }

    expect(keys).toEqual(['uploads/old'])
  })
})

describe('createClientUploadToken', () => {
  it('scopes the token to one new file at the key', async () => {
    const token = await createBlobAdapter().createClientUploadToken(
      'uploads/a',
      { maxBytes: 10, contentTypes: ['image/jpeg'], validUntil: 123 }
    )

    expect(token).toBe('client-token')
    expect(
      generateClientTokenFromReadWriteToken
    ).toHaveBeenCalledWith({
      token: 'vercel_blob_rw_store_secret',
      pathname: 'uploads/a',
      maximumSizeInBytes: 10,
      allowedContentTypes: ['image/jpeg'],
      validUntil: 123,
      addRandomSuffix: false,
      allowOverwrite: false
    })
  })
})
