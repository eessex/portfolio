/** @jest-environment node */
import { BlobNotFoundError, head, list } from '@vercel/blob'
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client'

import { createBlobAdapter } from '@/lib/storage/blob'
import { StoredFileTooLargeError } from '@/lib/storage/types'

jest.mock('@vercel/blob', () => {
  class BlobNotFoundError extends Error {}
  return {
    BlobNotFoundError,
    del: jest.fn(),
    head: jest.fn(),
    list: jest.fn(),
    put: jest.fn()
  }
})
jest.mock('@vercel/blob/client', () => ({
  generateClientTokenFromReadWriteToken: jest.fn(
    async () => 'client-token'
  )
}))

const headMock = jest.mocked(head)
const listMock = jest.mocked(list)
const fetchMock = jest.spyOn(global, 'fetch')

const originalEnv = process.env
beforeEach(() => {
  process.env = {
    ...originalEnv,
    BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_store_secret'
  }
  headMock.mockReset()
  fetchMock.mockReset()
})
afterEach(() => {
  process.env = originalEnv
})

function headResult(size: number) {
  return {
    size,
    url: 'https://store.public.blob.vercel-storage.com/uploads/a'
  } as Awaited<ReturnType<typeof head>>
}

describe('read', () => {
  it("returns a file's bytes", async () => {
    headMock.mockResolvedValueOnce(headResult(3))
    fetchMock.mockResolvedValueOnce(new Response('abc'))

    const bytes = await createBlobAdapter().read('uploads/a')

    expect(bytes?.toString()).toBe('abc')
  })

  it('returns undefined when no file is at the key', async () => {
    headMock.mockRejectedValueOnce(new BlobNotFoundError())

    await expect(
      createBlobAdapter().read('uploads/a')
    ).resolves.toBeUndefined()
  })

  it('refuses a file over maxBytes without downloading it', async () => {
    headMock.mockResolvedValueOnce(headResult(11))

    await expect(
      createBlobAdapter().read('uploads/a', { maxBytes: 10 })
    ).rejects.toBeInstanceOf(StoredFileTooLargeError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stops a download that runs past maxBytes despite its metadata', async () => {
    headMock.mockResolvedValueOnce(headResult(3))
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

  it('refuses a declared length over maxBytes', async () => {
    headMock.mockResolvedValueOnce(headResult(3))
    fetchMock.mockResolvedValueOnce(
      new Response('abc', { headers: { 'content-length': '11' } })
    )

    await expect(
      createBlobAdapter().read('uploads/a', { maxBytes: 10 })
    ).rejects.toBeInstanceOf(StoredFileTooLargeError)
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
