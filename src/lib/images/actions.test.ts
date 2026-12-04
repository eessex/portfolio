import { updateTag } from 'next/cache'
import { z } from 'zod'

import { sql } from '@/lib/db'
import { runFormAction } from '@/lib/form-action'
import {
  deleteImage,
  editImage,
  resolveCoverImageId,
  resolveOrderedImageIds,
  saveImageFromFields
} from '@/lib/images/actions'
import {
  createImageFixture,
  imageFixture
} from '@/lib/images/fixtures'
import { scheduleVariantRefresh } from '@/lib/images/refresh-variants'
import type { CreateImage, Image } from '@/lib/images/schemas/db'
import {
  deleteImageFile,
  deleteOrphanedOriginal,
  deleteStagedUpload,
  uploadFile
} from '@/lib/images/upload'
import { VARIANT_VERSION } from '@/lib/images/util'
import { formDataFromObject, mockFile } from '@/test/helpers'

jest.mock('@/lib/images/upload', () => ({
  uploadFile: jest.fn(),
  deleteImageFile: jest.fn(),
  deleteOrphanedOriginal: jest.fn(),
  deleteStagedUpload: jest.fn()
}))

jest.mock('@/lib/images/refresh-variants', () => ({
  scheduleVariantRefresh: jest.fn()
}))

const deleteImageFileMock = deleteImageFile as jest.Mock
const deleteStagedUploadMock = jest.mocked(deleteStagedUpload)
const deleteOrphanedOriginalMock = jest.mocked(deleteOrphanedOriginal)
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
  beforeEach(() => {
    jest.clearAllMocks()
    // drops Once values a test queued but never used
    mockSql.mockReset()
    uploadFileMock.mockReset()
  })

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

    it('upserts on the id, for a retry after an unconfirmed insert', async () => {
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
    })

    it('refuses to rewrite an older row the upsert conflicts with', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      // the DO UPDATE's age check skipped the conflicting row
      mockSql.mockResolvedValueOnce([])
      const warnSpy = jest
        .spyOn(console, 'warn')
        .mockImplementation(() => {})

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
      // the files are the older row's, so they stay
      expect(deleteImageFileMock).not.toHaveBeenCalled()
      expect(deleteStagedUploadMock).not.toHaveBeenCalled()
      warnSpy.mockRestore()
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
      const queries = mockSql.mock.calls.map(([strings]) =>
        (strings as unknown as string[]).join('')
      )
      expect(queries.join()).not.toContain('INSERT')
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

  describe('settling an upload with its save', () => {
    const storedFile = {
      id: uploadedFixture.id,
      url: uploadedFixture.url,
      format: 'jpeg',
      variantVersion: undefined
    }
    // fresh each time: the upload strips its fields from the object
    const newImageFields = () => ({
      ...createImageFixture,
      uploadId: UPLOAD_ID,
      uploadFilename: 'uploaded-image.jpg'
    })
    const tooWide = { ...uploadedFixture, width: 12000, height: 600 }
    const sqlText = (n: number) =>
      (mockSql.mock.calls[n]?.[0] as unknown as string[]).join('')

    it('deletes only the staged copy once the image is saved', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql.mockResolvedValueOnce([imageFixture])

      const res = await editImage(
        formDataFromObject(newImageFields())
      )

      expect(res?.ok).toBe(true)
      expect(deleteStagedUploadMock).toHaveBeenCalledWith(
        uploadedFixture.id
      )
      expect(deleteImageFileMock).not.toHaveBeenCalled()
    })

    it('deletes the stored files but keeps the staged copy when validation fails', async () => {
      uploadFileMock.mockResolvedValueOnce(tooWide)
      mockSql.mockResolvedValueOnce([]) // no row uses them

      const res = await editImage(
        formDataFromObject(newImageFields())
      )

      expect(res?.ok).toBe(false)
      expect(deleteImageFileMock).toHaveBeenCalledWith(storedFile)
      // so a corrected resubmit can store it again
      expect(deleteStagedUploadMock).not.toHaveBeenCalled()
    })

    it("keeps an earlier save's files when a resubmit fails before its insert", async () => {
      uploadFileMock.mockResolvedValueOnce(tooWide)
      mockSql.mockResolvedValueOnce([{ '?column?': 1 }])

      const res = await editImage(
        formDataFromObject(newImageFields())
      )

      expect(res?.ok).toBe(false)
      expect(sqlText(0)).toContain('SELECT 1 FROM images')
      expect(deleteImageFileMock).not.toHaveBeenCalled()
    })

    it("keeps an earlier save's row and files when a resubmit's parent form fails", async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      // the upsert matched the earlier save's row
      mockSql.mockResolvedValueOnce([
        { ...imageFixture, is_inserted: false }
      ])

      const res = await runFormAction({
        formData: formDataFromObject({}),
        schema: z.object({ title: z.string() }),
        itemType: 'projects',
        prepare: async (data) => {
          await saveImageFromFields(newImageFields())
          return data
        },
        save: jest.fn(),
        invalidate: jest.fn()
      })

      expect(res?.ok).toBe(false)
      expect(mockSql).toHaveBeenCalledTimes(1)
      expect(deleteImageFileMock).not.toHaveBeenCalled()
      expect(deleteStagedUploadMock).not.toHaveBeenCalled()
    })

    it("deletes a resubmit's original when the earlier row has another format", async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      // saved before normalizing, as a PNG
      mockSql.mockResolvedValueOnce([
        { ...imageFixture, format: 'png', is_inserted: false }
      ])

      const res = await editImage(
        formDataFromObject(newImageFields())
      )

      expect(res?.ok).toBe(true)
      expect(deleteOrphanedOriginalMock).toHaveBeenCalledWith(
        uploadedFixture.id,
        'jpeg'
      )
    })

    it("keeps a resubmit's original when the earlier row has its format", async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql.mockResolvedValueOnce([
        { ...imageFixture, format: 'jpeg', is_inserted: false }
      ])

      await editImage(formDataFromObject(newImageFields()))

      expect(deleteOrphanedOriginalMock).not.toHaveBeenCalled()
    })

    it('keeps every file when the insert may still land', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql.mockRejectedValueOnce(new Error('fetch failed'))
      const warnSpy = jest
        .spyOn(console, 'warn')
        .mockImplementation(() => {})

      const res = await editImage(
        formDataFromObject(newImageFields())
      )

      expect(res?.ok).toBe(false)
      expect(mockSql).toHaveBeenCalledTimes(1)
      expect(deleteImageFileMock).not.toHaveBeenCalled()
      expect(deleteStagedUploadMock).not.toHaveBeenCalled()
      warnSpy.mockRestore()
    })

    it('settles a standalone inline save by whether it threw', async () => {
      uploadFileMock.mockResolvedValueOnce(tooWide)
      mockSql.mockResolvedValueOnce([]) // no row uses them

      await expect(
        saveImageFromFields(newImageFields())
      ).rejects.toThrow()
      expect(deleteImageFileMock).toHaveBeenCalledWith(storedFile)
    })

    it("removes an inline image's row and files when the parent form fails", async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql
        .mockResolvedValueOnce([
          { ...imageFixture, is_inserted: true }
        ]) // INSERT
        .mockResolvedValueOnce([]) // DELETE

      const res = await runFormAction({
        formData: formDataFromObject(
          Object.fromEntries(
            Object.entries(newImageFields()).map(([key, value]) => [
              `images[0].${key}`,
              value
            ])
          )
        ),
        schema: z.object({ title: z.string() }),
        itemType: 'projects',
        prepare: async (data) => ({
          ...data,
          ...(await resolveOrderedImageIds(data))
        }),
        save: jest.fn(),
        invalidate: jest.fn()
      })

      expect(res?.ok).toBe(false)
      expect(sqlText(1)).toContain('DELETE FROM images')
      expect(mockSql.mock.calls[1]).toContain(uploadedFixture.id)
      expect(deleteImageFileMock).toHaveBeenCalledWith(storedFile)
      expect(deleteStagedUploadMock).not.toHaveBeenCalled()
    })

    it('keeps the files when deleting the orphaned row fails', async () => {
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
      mockSql
        .mockResolvedValueOnce([
          { ...imageFixture, is_inserted: true }
        ]) // INSERT
        .mockRejectedValueOnce(new Error('DB down')) // DELETE
      const errorSpy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => {})

      await runFormAction({
        formData: formDataFromObject({}),
        schema: z.object({ title: z.string() }),
        itemType: 'projects',
        prepare: async (data) => {
          await saveImageFromFields(newImageFields())
          return data
        },
        save: jest.fn(),
        invalidate: jest.fn()
      })

      expect(deleteImageFileMock).not.toHaveBeenCalled()
      errorSpy.mockRestore()
    })

    it('finishes an inline cleanup before a parent that failed early returns', async () => {
      let finishUpload!: (value: unknown) => void
      uploadFileMock.mockReturnValueOnce(
        new Promise((resolve) => (finishUpload = resolve))
      )

      const errorSpy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      const res = runFormAction({
        formData: formDataFromObject({ title: 'A project' }),
        schema: z.object({ title: z.string() }),
        itemType: 'projects',
        prepare: async (data) => {
          await Promise.all([
            saveImageFromFields(newImageFields()),
            Promise.reject(new Error('Bad link'))
          ])
          return data
        },
        save: jest.fn(),
        invalidate: jest.fn()
      })
      mockSql.mockResolvedValueOnce([]) // no row uses them
      setTimeout(() => finishUpload(tooWide), 10)

      expect((await res)?.ok).toBe(false)
      expect(deleteImageFileMock).toHaveBeenCalledWith(storedFile)
      errorSpy.mockRestore()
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
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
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
      uploadFileMock.mockResolvedValueOnce(uploadedFixture)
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
