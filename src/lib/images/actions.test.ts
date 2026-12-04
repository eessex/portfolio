import { updateTag } from 'next/cache'

import { sql } from '@/lib/db'
import {
  deleteImage,
  editImage,
  resolveCoverImageId,
  resolveOrderedImageIds,
  saveImageFromFields
} from '@/lib/images/actions'
import { fetchRetriedUploadImage } from '@/lib/images/data'
import {
  createImageFixture,
  imageFixture
} from '@/lib/images/fixtures'
import { scheduleVariantRefresh } from '@/lib/images/refresh-variants'
import type { CreateImage, Image } from '@/lib/images/schemas/db'
import {
  deleteImageFile,
  discardStagedUpload,
  uploadFile
} from '@/lib/images/upload'
import { VARIANT_VERSION } from '@/lib/images/util'
import { formDataFromObject, mockFile } from '@/test/helpers'

jest.mock('@/lib/images/upload', () => ({
  uploadFile: jest.fn(),
  deleteImageFile: jest.fn(),
  discardStagedUpload: jest.fn()
}))
// the retry lookup; most tests save a fresh upload
jest.mock('@/lib/images/data', () => ({
  ...jest.requireActual('@/lib/images/data'),
  fetchRetriedUploadImage: jest.fn()
}))
const fetchRetriedUploadImageMock = jest.mocked(
  fetchRetriedUploadImage
)
const discardStagedUploadMock = jest.mocked(discardStagedUpload)

jest.mock('@/lib/images/refresh-variants', () => ({
  scheduleVariantRefresh: jest.fn()
}))

const deleteImageFileMock = deleteImageFile as jest.Mock
const uploadFileMock = uploadFile as jest.Mock
const scheduleVariantRefreshMock = jest.mocked(scheduleVariantRefresh)

const UPLOAD_ID = '9b2f6c1e-3d4a-4b5c-8d6e-7f8091a2b3c4'

const uploadedFixture = {
  id: '9b2f6a1e-4c3d-4e5f-8a7b-1c2d3e4f5a6b',
  format: 'jpeg',
  width: 1600,
  height: 900,
  originalFilename: 'uploaded-image.jpg',
  contentHash: 'a'.repeat(64),
  url: 'https://example.com/images/9b2f6a1e-4c3d-4e5f-8a7b-1c2d3e4f5a6b.jpg'
}

jest.mock('@/lib/db', () => ({
  sql: jest.fn()
}))
const mockSql = jest.mocked(sql)

describe('Image Actions', () => {
  beforeEach(() => jest.clearAllMocks())

  describe('#deleteImage', () => {
    it('can delete a image', async () => {
      mockSql.mockResolvedValueOnce([imageFixture])
      deleteImageFileMock.mockResolvedValueOnce(undefined)
      const res = await deleteImage(imageFixture)

      expect(res).toEqual({ ok: true })
      expect(deleteImageFileMock).toHaveBeenCalledWith({
        id: imageFixture.id,
        url: imageFixture.url,
        format: undefined
      })
      expect(updateTag).toHaveBeenCalledWith('images')
      // images are embedded into cached release/event/project/edition pages
      expect(updateTag).toHaveBeenCalledWith('releases')
    })

    it('can handle generic errors', async () => {
      mockSql.mockRejectedValueOnce(new Error('DB error'))
      const res = await deleteImage(imageFixture)
      expect(deleteImageFileMock).not.toHaveBeenCalled()

      expect(res!.message).toBe('Failed to delete image: DB error.')
    })

    it('can handle image not found', async () => {
      mockSql.mockResolvedValueOnce([])
      const res = await deleteImage(imageFixture)
      expect(deleteImageFileMock).not.toHaveBeenCalled()

      expect(res!.message).toBe(
        'Failed to delete image: Image not found.'
      )
    })

    it('can handle storage deletion errors', async () => {
      mockSql.mockResolvedValueOnce([imageFixture])
      deleteImageFileMock.mockRejectedValueOnce(new Error('S3 error'))
      const res = await deleteImage(imageFixture)

      expect(res!.message).toBe('Failed to delete image: S3 error.')
    })
  })

  describe('#editImage', () => {
    it('can edit an existing image', async () => {
      mockSql
        .mockResolvedValueOnce([imageFixture]) // fetchImagesByIds
        .mockResolvedValueOnce([imageFixture]) // UPDATE ... RETURNING *
      const res = await editImage(
        formDataFromObject(imageFixture),
        imageFixture.id
      )

      expect(uploadFileMock).not.toHaveBeenCalled()
      expect(res?.ok).toBe(true)
      expect((res?.res as Image)?.caption).toEqual(
        'This is a new image for testing purposes.'
      )
      expect(updateTag).toHaveBeenCalledWith('images')
      expect(mockSql).toHaveBeenCalledTimes(2)
    })

    it('refreshes older variants after saving', async () => {
      const staleRow = {
        ...imageFixture,
        format: 'jpeg',
        variant_version: 1
      }
      mockSql
        .mockResolvedValueOnce([staleRow])
        .mockResolvedValueOnce([staleRow])

      await editImage(
        formDataFromObject(imageFixture),
        imageFixture.id
      )

      expect(scheduleVariantRefreshMock).toHaveBeenCalledWith({
        id: imageFixture.id,
        format: 'jpeg'
      })
    })

    it('skips the refresh when the save fails', async () => {
      mockSql
        .mockResolvedValueOnce([
          { ...imageFixture, format: 'jpeg', variant_version: 1 }
        ])
        .mockRejectedValueOnce(new Error('DB error'))

      await editImage(
        formDataFromObject(imageFixture),
        imageFixture.id
      )

      expect(scheduleVariantRefreshMock).not.toHaveBeenCalled()
    })

    it('leaves current variants alone on save', async () => {
      const row = {
        ...imageFixture,
        format: 'jpeg',
        variant_version: VARIANT_VERSION
      }
      mockSql
        .mockResolvedValueOnce([row])
        .mockResolvedValueOnce([row])

      await editImage(
        formDataFromObject(imageFixture),
        imageFixture.id
      )

      expect(scheduleVariantRefreshMock).not.toHaveBeenCalled()
    })

    it('merges submitted fields with the existing image on update', async () => {
      mockSql
        .mockResolvedValueOnce([imageFixture])
        .mockResolvedValueOnce([imageFixture])

      // only url (required) is submitted; caption/title should fall
      // back to the existing image's values
      await editImage(
        formDataFromObject({ url: imageFixture.url }),
        imageFixture.id
      )

      const [, alt, caption] = mockSql.mock
        .calls[1] as unknown as string[]
      expect(alt).toBe(null)
      expect(caption).toBe(imageFixture.caption)
    })

    it('can create a new image', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      const formData = formDataFromObject({
        ...createImageFixture,
        uploadId: UPLOAD_ID,
        uploadFilename: 'uploaded-image.jpg'
      })

      mockSql.mockResolvedValueOnce([imageFixture])
      const res = await editImage(formData)

      expect(uploadFileMock).toHaveBeenCalled()
      expect(res?.ok).toBe(true)
      expect((res?.res as Image)?.caption).toEqual(
        'This is a new image for testing purposes.'
      )
      expect((res?.res as Image)?.id).toEqual(
        '3fa85f64-5717-4562-b3fc-2c963f66afa6'
      )
      expect(updateTag).toHaveBeenCalledWith('images')
      // images are embedded into cached release/event/project/edition pages
      expect(updateTag).toHaveBeenCalledWith('releases')
      expect(mockSql).toHaveBeenCalledTimes(1)
    })

    it('stores the upload the browser staged, by its id and filename', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql.mockResolvedValueOnce([imageFixture])

      await editImage(
        formDataFromObject({
          ...createImageFixture,
          uploadId: UPLOAD_ID,
          uploadFilename: 'IMG_0001.JPG'
        })
      )

      expect(uploadFileMock).toHaveBeenCalledWith(
        { uploadId: UPLOAD_ID, filename: 'IMG_0001.JPG' },
        undefined
      )
    })

    it('asks a page from before direct upload to reload rather than taking its file', async () => {
      const res = await editImage(
        formDataFromObject({
          ...createImageFixture,
          file: mockFile('photo.jpg', 2048, 'image/jpeg')
        })
      )

      expect(res?.ok).toBe(false)
      expect(res!.message).toContain(
        'Reload it and add the image again'
      )
      expect(uploadFileMock).not.toHaveBeenCalled()
      expect(mockSql).not.toHaveBeenCalled()
    })

    it('inserts the row with the id and file fields the upload issued', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql.mockResolvedValueOnce([imageFixture])

      await editImage(
        formDataFromObject({
          ...createImageFixture,
          // never trusted from the form
          id: imageFixture.id,
          format: 'png',
          uploadId: UPLOAD_ID,
          uploadFilename: 'uploaded-image.jpg'
        })
      )

      const params = (mockSql.mock.calls[0] as unknown[]).slice(1)
      expect(params[0]).toBe(uploadedFixture.id)
      expect(params).toEqual(
        expect.arrayContaining([
          uploadedFixture.url,
          'jpeg',
          1600,
          900,
          'uploaded-image.jpg',
          uploadedFixture.contentHash
        ])
      )
    })

    it('upserts on the id and then discards the staged file', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql.mockResolvedValueOnce([imageFixture])

      await editImage(
        formDataFromObject({
          ...createImageFixture,
          uploadId: UPLOAD_ID,
          uploadFilename: 'uploaded-image.jpg'
        })
      )

      const query = (
        mockSql.mock.calls[0]?.[0] as unknown as string[]
      ).join('')
      expect(query).toContain('ON CONFLICT (id) DO UPDATE')
      expect(discardStagedUploadMock).toHaveBeenCalledWith(
        uploadedFixture.id
      )
    })

    it('keeps the staged file when the save is refused, so it can be retried', async () => {
      uploadFileMock.mockResolvedValueOnce({
        ...uploadedFixture,
        width: 12000,
        height: 600
      })

      await editImage(
        formDataFromObject({
          ...createImageFixture,
          uploadId: UPLOAD_ID,
          uploadFilename: 'banner.jpg'
        })
      )

      expect(discardStagedUploadMock).not.toHaveBeenCalled()
    })

    it('reuses the row an earlier, failed save kept, without uploading again', async () => {
      fetchRetriedUploadImageMock.mockResolvedValueOnce({
        ...imageFixture,
        ...uploadedFixture,
        id: UPLOAD_ID
      } as Image)
      mockSql.mockResolvedValueOnce([imageFixture])

      const res = await editImage(
        formDataFromObject({
          ...createImageFixture,
          uploadId: UPLOAD_ID,
          uploadFilename: 'uploaded-image.jpg'
        })
      )

      expect(res?.ok).toBe(true)
      expect(fetchRetriedUploadImageMock).toHaveBeenCalledWith(
        UPLOAD_ID
      )
      expect(uploadFileMock).not.toHaveBeenCalled()
      const params = (mockSql.mock.calls[0] as unknown[]).slice(1)
      expect(params[0]).toBe(UPLOAD_ID)
      expect(params).toContain(uploadedFixture.url)
    })

    it('uploads afresh when no recent row is kept for the id', async () => {
      // the lookup's age window leaves an older image out
      fetchRetriedUploadImageMock.mockResolvedValueOnce(undefined)
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql.mockResolvedValueOnce([imageFixture])

      await editImage(
        formDataFromObject({
          ...createImageFixture,
          uploadId: UPLOAD_ID,
          uploadFilename: 'uploaded-image.jpg'
        })
      )

      expect(uploadFileMock).toHaveBeenCalled()
    })

    it('refuses to rewrite an older row the upsert conflicts with', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      // the DO UPDATE's age check skipped the conflicting row
      mockSql.mockResolvedValueOnce([])

      const res = await editImage(
        formDataFromObject({
          ...createImageFixture,
          uploadId: UPLOAD_ID,
          uploadFilename: 'uploaded-image.jpg'
        })
      )

      const query = (
        mockSql.mock.calls[0]?.[0] as unknown as string[]
      ).join('')
      expect(query).toMatch(
        /DO UPDATE SET[\s\S]*WHERE images\.created_at >/
      )
      expect(res?.ok).toBe(false)
      expect(res!.message).toContain('too old to save again')
      expect(discardStagedUploadMock).not.toHaveBeenCalled()
    })

    it('asks to wait when a picked file has no upload id yet', async () => {
      const res = await editImage(
        formDataFromObject({
          ...createImageFixture,
          uploadId: '',
          uploadFilename: 'cat.jpg'
        })
      )

      expect(res?.ok).toBe(false)
      expect(res!.message).toContain("didn't finish uploading")
      expect(mockSql).not.toHaveBeenCalled()
    })

    it('refuses an out-of-range derived aspect before inserting', async () => {
      uploadFileMock.mockResolvedValueOnce({
        ...uploadedFixture,
        width: 12000,
        height: 600
      })

      const res = await editImage(
        formDataFromObject({
          ...createImageFixture,
          uploadId: UPLOAD_ID,
          uploadFilename: 'banner.jpg'
        })
      )

      expect(res?.ok).toBe(false)
      expect(mockSql).not.toHaveBeenCalled()
    })

    it('refuses a new file for an existing image, since its file never changes', async () => {
      const res = await editImage(
        formDataFromObject({
          ...imageFixture,
          uploadId: UPLOAD_ID,
          uploadFilename: 'other.jpg'
        }),
        imageFixture.id
      )

      expect(res?.ok).toBe(false)
      expect(res!.message).toContain(
        'To change the picture, remove this image and add a new one.'
      )
      expect(uploadFileMock).not.toHaveBeenCalled()
      expect(mockSql).not.toHaveBeenCalled()
    })

    it('returns a refused upload as a form error, saving nothing', async () => {
      uploadFileMock.mockRejectedValueOnce(
        new Error('Unsupported image format (tiff)')
      )
      const formData = formDataFromObject({
        ...createImageFixture,
        uploadId: UPLOAD_ID,
        uploadFilename: 'scan.jpg'
      })

      const res = await editImage(formData)

      expect(res?.ok).toBe(false)
      expect(res!.message).toBe(
        'Failed to save image: Unsupported image format (tiff).'
      )
      expect(mockSql).not.toHaveBeenCalled()
    })

    it('can handle generic errors', async () => {
      mockSql.mockRejectedValueOnce(new Error('DB error'))
      const res = await editImage(formDataFromObject(imageFixture))

      expect(res!.message).toBe('Failed to save image: DB error.')
    })

    it('can handle errors fetching the existing image on update', async () => {
      mockSql.mockRejectedValueOnce(new Error('DB error'))
      const res = await editImage(
        formDataFromObject(imageFixture),
        imageFixture.id
      )

      expect(res!.message).toBe('Failed to save image: DB error.')
    })

    it('can handle validation errors', async () => {
      const invalid: Partial<CreateImage> = { ...createImageFixture }
      delete invalid.url
      const res = await editImage(formDataFromObject(invalid))

      expect(res!.message).toBe('Failed to validate image.')
      expect(res!.errors).toEqual({ url: ['Required'] })
    })
  })

  describe('#saveImageFromFields', () => {
    it('uploads the file and creates an image from raw fields', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql.mockResolvedValueOnce([imageFixture])

      const res = await saveImageFromFields({
        ...createImageFixture,
        uploadId: UPLOAD_ID,
        uploadFilename: 'uploaded-image.jpg'
      })

      expect(uploadFileMock).toHaveBeenCalled()
      expect(res.caption).toEqual(
        'This is a new image for testing purposes.'
      )
      expect(mockSql).toHaveBeenCalledTimes(1)
    })

    it('normalizes empty-string fields before validating', async () => {
      mockSql.mockResolvedValueOnce([imageFixture])

      await saveImageFromFields({
        ...createImageFixture,
        type: 'press',
        alt: ''
      })

      const rows = mockSql.mock.calls[0] as unknown as string[]
      const [, , alt, , , type] = rows
      expect(type).toBe('press')
      expect(alt).toBe(null)
    })

    it('throws a descriptive error on invalid fields', async () => {
      const invalid: Partial<CreateImage> = { ...createImageFixture }
      delete invalid.url

      await expect(saveImageFromFields(invalid)).rejects.toThrow(
        'Invalid image data: Required'
      )
      expect(mockSql).not.toHaveBeenCalled()
    })
  })

  describe('#resolveOrderedImageIds', () => {
    it('returns the first entry as coverImageId and the rest as imageIds', async () => {
      const result = await resolveOrderedImageIds({
        'images[0].id': 'image-1',
        'images[1].id': 'image-2',
        'images[2].id': 'image-3'
      })

      expect(result).toEqual({
        coverImageId: 'image-1',
        imageIds: ['image-2', 'image-3']
      })
    })

    it('creates pending new images in place and preserves position for the cover', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql.mockResolvedValueOnce([
        {
          ...imageFixture,
          id: '44444444-4444-4444-8444-444444444444'
        }
      ])

      const result = await resolveOrderedImageIds({
        'images[0].aspect': 1.5,
        'images[0].caption': 'A brand new cover',
        'images[0].url': 'https://example.com/image.jpg',
        'images[1].id': 'image-2'
      })

      expect(result).toEqual({
        coverImageId: '44444444-4444-4444-8444-444444444444',
        imageIds: ['image-2']
      })
    })

    it('updates an edited existing entry (id + fields) in place', async () => {
      mockSql
        .mockResolvedValueOnce([imageFixture]) // fetchImagesByIds
        .mockResolvedValueOnce([imageFixture]) // UPDATE ... RETURNING *

      const result = await resolveOrderedImageIds({
        'images[0].id': 'image-1',
        'images[0].url': imageFixture.url,
        'images[0].aspect': 1.5,
        'images[0].caption': 'Edited caption'
      })

      expect(result).toEqual({
        coverImageId: imageFixture.id,
        imageIds: []
      })
      // a metadata-only edit keeps the existing file (no new upload)
      expect(uploadFileMock).not.toHaveBeenCalled()
      expect(mockSql).toHaveBeenCalledTimes(2)
    })

    it('returns an undefined coverImageId and empty imageIds when nothing is selected', async () => {
      const result = await resolveOrderedImageIds({ 'images[]': '' })

      expect(result).toEqual({
        coverImageId: undefined,
        imageIds: []
      })
    })

    it('ignores an untouched empty new slot', async () => {
      const result = await resolveOrderedImageIds({
        'images[0].uploadId': '',
        'images[0].caption': '',
        'images[0].alt': '',
        'images[0].title': '',
        'images[0].type': ''
      })

      expect(result).toEqual({
        coverImageId: undefined,
        imageIds: []
      })
      expect(uploadFileMock).not.toHaveBeenCalled()
      expect(mockSql).not.toHaveBeenCalled()
    })

    it('drops empty new slots but keeps a filled one, preserving order', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql.mockResolvedValueOnce([
        {
          ...imageFixture,
          id: '44444444-4444-4444-8444-444444444444'
        }
      ])

      const result = await resolveOrderedImageIds({
        'images[0].uploadId': '',
        'images[0].caption': '',
        'images[1].aspect': 1.5,
        'images[1].url': 'https://example.com/image.jpg',
        'images[2].id': 'image-2'
      })

      expect(result).toEqual({
        coverImageId: '44444444-4444-4444-8444-444444444444',
        imageIds: ['image-2']
      })
    })

    it('supports a custom field prefix', async () => {
      const result = await resolveOrderedImageIds(
        { 'gallery[0].id': 'image-1' },
        'gallery'
      )

      expect(result).toEqual({
        coverImageId: 'image-1',
        imageIds: []
      })
    })
  })

  describe('#resolveCoverImageId', () => {
    it('passes an existing coverImageId straight through', async () => {
      const data: Record<string, unknown> = {
        coverImageId: imageFixture.id
      }

      const id = await resolveCoverImageId(data)

      expect(id).toBe(imageFixture.id)
      expect(mockSql).not.toHaveBeenCalled()
      expect(uploadFileMock).not.toHaveBeenCalled()
    })

    it('updates the image when an id is submitted alongside edited fields', async () => {
      mockSql
        .mockResolvedValueOnce([imageFixture]) // fetchImagesByIds
        .mockResolvedValueOnce([imageFixture]) // UPDATE ... RETURNING *

      const data: Record<string, unknown> = {
        coverImageId: imageFixture.id,
        'coverImage.url': imageFixture.url,
        'coverImage.aspect': 1.5,
        'coverImage.caption': 'Edited caption'
      }

      const id = await resolveCoverImageId(data)

      expect(id).toBe(imageFixture.id)
      // a metadata-only edit keeps the existing file (no new upload)
      expect(uploadFileMock).not.toHaveBeenCalled()
      expect(mockSql).toHaveBeenCalledTimes(2)
      expect(data).not.toHaveProperty(['coverImage.url'])
      expect(data).not.toHaveProperty(['coverImage.caption'])
    })

    it('creates a new image from inline fields when a file is submitted', async () => {
      uploadFileMock.mockResolvedValueOnce(
        'https://example.com/uploaded.jpg'
      )
      mockSql.mockResolvedValueOnce([
        {
          ...imageFixture,
          id: '44444444-4444-4444-8444-444444444444'
        }
      ])

      const data: Record<string, unknown> = {
        'coverImage.uploadId': UPLOAD_ID,
        'coverImage.aspect': 1.5,
        'coverImage.caption': 'A brand new cover'
      }

      const id = await resolveCoverImageId(data)

      expect(id).toBe('44444444-4444-4444-8444-444444444444')
      expect(uploadFileMock).toHaveBeenCalledTimes(1)
      expect(mockSql).toHaveBeenCalledTimes(1)
    })

    it('strips prefixed image fields but leaves the parent title untouched', async () => {
      uploadFileMock.mockResolvedValueOnce(
        'https://example.com/uploaded.jpg'
      )
      mockSql.mockResolvedValueOnce([imageFixture])

      const data: Record<string, unknown> = {
        title: 'Site title',
        description: 'Site description',
        'coverImage.uploadId': UPLOAD_ID,
        'coverImage.aspect': 1.5,
        'coverImage.caption': 'cap',
        'coverImage.title': 'Image title'
      }

      await resolveCoverImageId(data)

      expect(data).not.toHaveProperty('coverImage.uploadId')
      expect(data).not.toHaveProperty('coverImage.aspect')
      expect(data).not.toHaveProperty('coverImage.caption')
      expect(data).not.toHaveProperty('coverImage.title')
      expect(data.title).toBe('Site title')
      expect(data.description).toBe('Site description')
    })

    it('reads the id and inline fields from a custom id field name', async () => {
      mockSql
        .mockResolvedValueOnce([imageFixture]) // fetchImagesByIds
        .mockResolvedValueOnce([imageFixture]) // UPDATE ... RETURNING *

      const data: Record<string, unknown> = {
        heroImageId: imageFixture.id,
        'heroImage.url': imageFixture.url,
        'heroImage.aspect': 1.5,
        'heroImage.caption': 'Edited caption'
      }

      const id = await resolveCoverImageId(data, 'heroImageId')

      expect(id).toBe(imageFixture.id)
      expect(mockSql).toHaveBeenCalledTimes(2)
      expect(data).not.toHaveProperty(['heroImage.url'])
    })

    it('returns undefined when neither a coverImageId nor a file is submitted', async () => {
      const id = await resolveCoverImageId({ description: 'x' })

      expect(id).toBeUndefined()
      expect(mockSql).not.toHaveBeenCalled()
      expect(uploadFileMock).not.toHaveBeenCalled()
    })
  })
})
