import { put } from '@vercel/blob/client'

import { createImageUpload } from '@/lib/images/upload'
import { MULTIPART_UPLOAD_SIZE } from '@/lib/images/util'
import { mockFile } from '@/test/helpers'
import {
  ImageUploadError,
  uploadImageFile
} from '@/ui/images/direct-upload'

// mocked globally in jest.setup.ts for the forms that use it
jest.unmock('@/ui/images/direct-upload')

jest.mock('@vercel/blob/client', () => ({ put: jest.fn() }))
jest.mock('@/lib/images/upload', () => ({
  createImageUpload: jest.fn()
}))

const putMock = jest.mocked(put)
const createImageUploadMock = jest.mocked(createImageUpload)

beforeEach(() => {
  putMock.mockReset()
  createImageUploadMock.mockResolvedValue({
    ok: true,
    id: 'staged-id',
    key: 'uploads/staged-id',
    token: 'client-token'
  })
})

describe('uploadImageFile', () => {
  it('uploads to the issued key with its token and returns the id', async () => {
    const file = mockFile('cat.jpg', 2048, 'image/jpeg')

    const id = await uploadImageFile(file, { isSvgAllowed: true })

    expect(id).toBe('staged-id')
    expect(createImageUploadMock).toHaveBeenCalledWith({
      isSvgAllowed: true
    })
    expect(putMock).toHaveBeenCalledWith(
      'uploads/staged-id',
      file,
      expect.objectContaining({
        access: 'public',
        token: 'client-token',
        contentType: 'image/jpeg',
        multipart: false
      })
    )
  })

  it('uploads a large file in parts', async () => {
    await uploadImageFile(
      mockFile('big.jpg', MULTIPART_UPLOAD_SIZE + 1, 'image/jpeg')
    )
    expect(putMock.mock.calls[0]?.[2]).toMatchObject({
      multipart: true
    })
  })

  it('reports progress as a percentage', async () => {
    putMock.mockImplementationOnce(async (_key, _body, options) => {
      options.onUploadProgress?.({
        loaded: 1,
        total: 2,
        percentage: 50
      })
      return {} as Awaited<ReturnType<typeof put>>
    })
    const onProgress = jest.fn()

    await uploadImageFile(mockFile('cat.jpg'), { onProgress })

    expect(onProgress).toHaveBeenCalledWith(50)
  })

  it('stops before uploading once aborted', async () => {
    // AbortController is mocked in jest.setup.ts
    const signal = { aborted: true } as AbortSignal

    await expect(
      uploadImageFile(mockFile('cat.jpg'), { signal })
    ).rejects.toThrow('Upload cancelled')
    expect(putMock).not.toHaveBeenCalled()
  })

  it('reports a refused upload token, eg a signed-out session, as such', async () => {
    createImageUploadMock.mockResolvedValueOnce({
      ok: false,
      message: 'You must be signed in to perform this action.'
    })

    const upload = uploadImageFile(mockFile('cat.jpg'))

    await expect(upload).rejects.toBeInstanceOf(ImageUploadError)
    await expect(upload).rejects.toThrow(
      '"cat.jpg" couldn\'t be uploaded: You must be signed in'
    )
    expect(putMock).not.toHaveBeenCalled()
  })

  it.each([
    [
      'Vercel Blob: Content type mismatch, image/tiff is not allowed.',
      "isn't a supported image"
    ],
    ['Vercel Blob: File is too large, 11 MB.', 'is too large'],
    ['Vercel Blob: Client token has expired.', 'took too long']
  ])('explains a refusal from storage: %s', async (blob, message) => {
    putMock.mockRejectedValueOnce(new Error(blob))

    const upload = uploadImageFile(mockFile('cat.jpg'))

    await expect(upload).rejects.toBeInstanceOf(ImageUploadError)
    await expect(upload).rejects.toThrow(message)
  })

  it('passes other failures through, as a connection problem', async () => {
    const offline = new TypeError('Failed to fetch')
    putMock.mockRejectedValueOnce(offline)

    await expect(uploadImageFile(mockFile('cat.jpg'))).rejects.toBe(
      offline
    )
  })
})
