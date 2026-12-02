import { put } from '@vercel/blob/client'

import { createImageUpload } from '@/lib/images/upload'
import { MULTIPART_UPLOAD_SIZE } from '@/lib/images/util'
import { mockFile } from '@/test/helpers'
import { uploadImageFile } from '@/ui/images/direct-upload'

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
})
