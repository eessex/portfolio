/** @jest-environment node */
import { createHash } from 'node:crypto'

import { after } from 'next/server'
import sharp from 'sharp'

import { normalizeOriginal } from '@/lib/images/normalize'
import {
  createImageUpload,
  deleteImageFile,
  deleteOrphanedOriginal,
  deleteStagedUpload,
  uploadFile,
  type UploadOptions
} from '@/lib/images/upload'
import {
  MAX_UPLOAD_FILE_SIZE,
  STALE_UPLOAD_AGE_MS,
  VARIANT_VERSION,
  VARIANT_VERSIONS,
  VARIANT_WIDTHS,
  variantWidths,
  writtenVariantWidths
} from '@/lib/images/util'
import { StoredFileTooLargeError } from '@/lib/storage/types'

jest.mock('@/lib/images/util', () => ({
  ...jest.requireActual('@/lib/images/util'),
  // small enough to exceed with a few test frames
  MAX_ANIMATION_PIXELS: 2_000_000
}))

jest.mock('@/lib/images/normalize', () => {
  const actual = jest.requireActual('@/lib/images/normalize')
  return {
    ...actual,
    normalizeOriginal: jest.fn(actual.normalizeOriginal)
  }
})

const mockPut = jest.fn()
const mockDelete = jest.fn()
const mockRead = jest.fn()
const mockList = jest.fn()
const mockCreateToken = jest.fn()
jest.mock('@/lib/storage', () => ({
  storageAdapter: () => ({
    provider: 'blob',
    put: mockPut,
    read: mockRead,
    delete: mockDelete,
    list: mockList,
    createClientUploadToken: mockCreateToken,
    publicUrl: (key: string) => `https://bucket.example/${key}`
  })
}))

// files the browser has uploaded to uploads/{id}
const staged = new Map<string, Buffer>()
beforeEach(() => {
  staged.clear()
  mockRead.mockReset()
  mockRead.mockImplementation(async (key: string) => staged.get(key))
  mockDelete.mockReset()
})

/** Stages a file the way the browser would, then saves it. */
async function uploadStaged(file: File, options?: UploadOptions) {
  const uploadId = crypto.randomUUID()
  staged.set(
    `uploads/${uploadId}`,
    Buffer.from(await file.arrayBuffer())
  )
  return uploadFile({ uploadId, filename: file.name }, options)
}

const originalEnv = process.env
beforeEach(() => {
  process.env = {
    ...originalEnv,
    BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_bucket_secret',
    BLOB_STORE_ID: ''
  }
})
afterEach(() => {
  process.env = originalEnv
})

async function imageFile(
  format: 'jpeg' | 'png' | 'tiff',
  name: string,
  type = 'image/jpeg',
  { width = 800, height = 600 } = {}
) {
  const bytes = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: '#000'
    }
  })
    .toFormat(format)
    .toBuffer()
  return new File([new Uint8Array(bytes)], name, { type })
}

describe('uploadFile', () => {
  beforeEach(() => {
    mockPut.mockReset()
  })

  it('issues an id and stores the original at images/{id}.{ext}', async () => {
    const res = await uploadStaged(
      await imageFile('jpeg', 'IMG_0001.JPG')
    )

    expect(res.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(mockPut).toHaveBeenCalledWith(
      `images/${res.id}.jpg`,
      expect.any(Buffer),
      'image/jpeg',
      { isOverwriteAllowed: true }
    )
    expect(res).toEqual({
      id: res.id,
      format: 'jpeg',
      width: 800,
      height: 600,
      originalFilename: 'IMG_0001.JPG',
      contentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      url: `https://bucket.example/images/${res.id}.jpg`,
      blurDataUrl: expect.stringMatching(/^data:image\/webp;base64,/),
      variantVersion: VARIANT_VERSION
    })
  })

  it('stores an opaque PNG photo as a JPEG, hashing the stored bytes', async () => {
    const bytes = await sharp({
      create: {
        width: 800,
        height: 600,
        channels: 3,
        background: '#000',
        noise: { type: 'gaussian', mean: 128, sigma: 30 }
      }
    })
      .png()
      .toBuffer()

    const res = await uploadStaged(
      new File([new Uint8Array(bytes)], 'scan.png', {
        type: 'image/png'
      })
    )

    const call = mockPut.mock.calls.find(
      ([key]) => key === `images/${res.id}.jpg`
    )
    expect(call?.[2]).toBe('image/jpeg')
    const stored = call?.[1] as Buffer
    expect(stored.length).toBeLessThan(bytes.length)
    expect(res).toMatchObject({
      format: 'jpeg',
      url: `https://bucket.example/images/${res.id}.jpg`,
      contentHash: createHash('sha256').update(stored).digest('hex')
    })
    expect(mockPut).not.toHaveBeenCalledWith(
      `images/${res.id}.png`,
      expect.anything(),
      expect.anything(),
      expect.anything()
    )
  })

  it('writes variant widths as WebP up to the original, never wider', async () => {
    const res = await uploadStaged(
      await imageFile('jpeg', 'IMG_0001.JPG')
    )

    const written = writtenVariantWidths(VARIANT_VERSION, 800)
    expect(written).toEqual([192, 256, 640, 800])
    for (const width of VARIANT_WIDTHS.filter(
      (w) => !written.includes(w)
    )) {
      expect(mockPut).not.toHaveBeenCalledWith(
        `images/${res.id}_v${VARIANT_VERSION}_${width}.webp`,
        expect.anything(),
        expect.anything(),
        expect.anything()
      )
    }
    for (const width of written) {
      const call = mockPut.mock.calls.find(
        ([key]) =>
          key === `images/${res.id}_v${VARIANT_VERSION}_${width}.webp`
      )
      expect(call?.[2]).toBe('image/webp')
      const meta = await sharp(call?.[1] as Buffer).metadata()
      expect(meta.format).toBe('webp')
      expect(meta.width).toBe(Math.min(width, 800))
    }
  })

  it('keeps an animated GIF animated in every variant', async () => {
    const frame = (background: string) =>
      sharp({
        create: { width: 800, height: 600, channels: 3, background }
      })
        .png()
        .toBuffer()
    const bytes = await sharp(
      [await frame('#000'), await frame('#fff')],
      { join: { animated: true } }
    )
      .gif()
      .toBuffer()
    const res = await uploadStaged(
      new File([new Uint8Array(bytes)], 'loop.gif', {
        type: 'image/gif'
      })
    )

    expect(res).toMatchObject({
      format: 'gif',
      width: 800,
      height: 600
    })
    for (const width of writtenVariantWidths(VARIANT_VERSION, 800)) {
      const call = mockPut.mock.calls.find(
        ([key]) =>
          key === `images/${res.id}_v${VARIANT_VERSION}_${width}.webp`
      )
      const meta = await sharp(call?.[1] as Buffer, {
        animated: true
      }).metadata()
      expect(meta.pages).toBe(2)
    }
  })

  it('refuses an animation whose frames together are too many pixels', async () => {
    // distinct, or the encoder merges them
    const frames = await Promise.all(
      ['#000', '#333', '#666', '#999', '#ccc'].map((background) =>
        sharp({
          create: { width: 800, height: 600, channels: 3, background }
        })
          .png()
          .toBuffer()
      )
    )
    const bytes = await sharp(frames, { join: { animated: true } })
      .gif()
      .toBuffer()

    await expect(
      uploadStaged(
        new File([new Uint8Array(bytes)], 'long.gif', {
          type: 'image/gif'
        })
      )
    ).rejects.toThrow('"long.gif" has too many frames')
    expect(mockPut).not.toHaveBeenCalled()
  })

  it('saves without variants when writing them fails', async () => {
    mockPut.mockImplementation(async (key: string) => {
      if (key.endsWith('.webp')) throw new Error('storage down')
    })
    const errorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {})

    const res = await uploadStaged(
      await imageFile('jpeg', 'IMG_0001.JPG')
    )

    expect(res.url).toMatch(/\.jpg$/)
    expect(res.variantVersion).toBeUndefined()
    errorSpy.mockRestore()
  })

  it('records the size as displayed, after EXIF rotation', async () => {
    const bytes = await sharp({
      create: {
        width: 800,
        height: 600,
        channels: 3,
        background: '#000'
      }
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()
    const res = await uploadStaged(
      new File([new Uint8Array(bytes)], 'rotated.jpg', {
        type: 'image/jpeg'
      })
    )

    expect(res).toMatchObject({ width: 600, height: 800 })
  })

  it('stores same-named files under different keys', async () => {
    const first = await uploadStaged(
      await imageFile('jpeg', 'IMG_0001.JPG')
    )
    const second = await uploadStaged(
      await imageFile('jpeg', 'IMG_0001.JPG')
    )

    expect(first.url).not.toBe(second.url)
  })

  it('takes the extension and Content-Type from the bytes, not the name or MIME type', async () => {
    const res = await uploadStaged(
      await imageFile('png', 'photo.jpg', 'image/jpeg')
    )

    expect(res.format).toBe('png')
    expect(mockPut).toHaveBeenCalledWith(
      `images/${res.id}.png`,
      expect.any(Buffer),
      'image/png',
      { isOverwriteAllowed: true }
    )
  })

  it('stores a sanitized SVG as-is, with no size minimum or variants', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40" onload="alert(1)"><script>alert(1)</script><path d="M0 0h100v40z"/></svg>'
    const res = await uploadStaged(
      new File([svg], 'logo.svg', { type: 'image/svg+xml' }),
      { isSvgAllowed: true }
    )

    expect(mockPut).toHaveBeenCalledTimes(1)
    const [key, bytes, contentType] = mockPut.mock.calls[0]!
    expect(key).toBe(`images/${res.id}.svg`)
    expect(contentType).toBe('image/svg+xml')
    expect(bytes.toString()).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><path d="M0 0h100v40z"/></svg>'
    )
    expect(res).toEqual({
      id: res.id,
      format: 'svg',
      width: 100,
      height: 40,
      originalFilename: 'logo.svg',
      contentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      url: `https://bucket.example/images/${res.id}.svg`
    })
  })

  it('refuses an SVG with an aspect over 10:1', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 100"><path d="M0 0h10v10z"/></svg>'
    await expect(
      uploadStaged(new File([svg], 'wide.svg'), {
        isSvgAllowed: true
      })
    ).rejects.toThrow(/too long and thin/)
    expect(mockPut).not.toHaveBeenCalled()
  })

  it('refuses an SVG unless allowed, without uploading', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><path d="M0 0h10v10z"/></svg>'
    await expect(
      uploadStaged(new File([svg], 'logo.svg'))
    ).rejects.toThrow(
      'Unsupported image format (svg); use JPEG, PNG, WebP or GIF'
    )
    expect(mockPut).not.toHaveBeenCalled()
  })

  it('refuses an unsupported format without uploading', async () => {
    await expect(
      uploadStaged(await imageFile('tiff', 'scan.jpg'))
    ).rejects.toThrow('Unsupported image format (tiff)')
    expect(mockPut).not.toHaveBeenCalled()
  })

  it('refuses a file that is not an image', async () => {
    const file = new File(['not an image'], 'fake.jpg', {
      type: 'image/jpeg'
    })

    await expect(uploadStaged(file)).rejects.toThrow(
      'File is not a readable image'
    )
    expect(mockPut).not.toHaveBeenCalled()
  })

  it('refuses a short edge under 600 px without uploading', async () => {
    await expect(
      uploadStaged(
        await imageFile('jpeg', 'thumb.jpg', 'image/jpeg', {
          width: 1200,
          height: 599
        })
      )
    ).rejects.toThrow('"thumb.jpg" is too small')
    expect(mockPut).not.toHaveBeenCalled()
  })

  it('refuses an aspect over 10:1 without uploading', async () => {
    await expect(
      uploadStaged(
        await imageFile('jpeg', 'banner.jpg', 'image/jpeg', {
          width: 12000,
          height: 600
        })
      )
    ).rejects.toThrow('"banner.jpg" is too long and thin')
    expect(mockPut).not.toHaveBeenCalled()
  })

  it('refuses more than 40 MP without uploading', async () => {
    await expect(
      uploadStaged(
        await imageFile('jpeg', 'huge.jpg', 'image/jpeg', {
          width: 8000,
          height: 5001
        })
      )
    ).rejects.toThrow('"huge.jpg" is too large')
    expect(mockPut).not.toHaveBeenCalled()
  })

  it('accepts a 600 px short edge', async () => {
    const res = await uploadStaged(
      await imageFile('jpeg', 'portrait.jpg', 'image/jpeg', {
        width: 600,
        height: 900
      })
    )
    expect(res.url).toMatch(/\.jpg$/)
  })

  it('stores the original under the issued upload id', async () => {
    const res = await uploadStaged(
      await imageFile('jpeg', 'IMG_0001.JPG')
    )
    const [[uploadKey]] = mockRead.mock.calls
    expect(uploadKey).toBe(`uploads/${res.id}`)
  })

  it('keeps the staged upload, so a failed save can be retried', async () => {
    const file = await imageFile('jpeg', 'IMG_0001.JPG')
    const uploadId = crypto.randomUUID()
    staged.set(
      `uploads/${uploadId}`,
      Buffer.from(await file.arrayBuffer())
    )

    await uploadFile({ uploadId, filename: file.name })
    const retried = await uploadFile({
      uploadId,
      filename: file.name
    })

    expect(retried.id).toBe(uploadId)
    expect(mockDelete).not.toHaveBeenCalledWith(`uploads/${uploadId}`)
    // the retry rewrites the same original rather than failing on it
    expect(mockPut).toHaveBeenCalledWith(
      `images/${uploadId}.jpg`,
      expect.any(Buffer),
      'image/jpeg',
      { isOverwriteAllowed: true }
    )
  })

  it('keeps the staged upload after storing it, for a resubmit', async () => {
    const res = await uploadStaged(
      await imageFile('jpeg', 'IMG_0001.JPG')
    )
    expect(mockDelete).not.toHaveBeenCalledWith(`uploads/${res.id}`)
  })

  it('deletes the staged upload once its image is saved', async () => {
    const res = await uploadStaged(
      await imageFile('jpeg', 'IMG_0001.JPG')
    )
    await deleteStagedUpload(res.id.toUpperCase())
    expect(mockDelete).toHaveBeenCalledWith(`uploads/${res.id}`)
  })

  it('ignores a staged upload id that is not a UUID', async () => {
    await deleteStagedUpload('../images/x')
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('deletes the staged upload when the image is refused', async () => {
    await expect(
      uploadStaged(await imageFile('tiff', 'scan.jpg'))
    ).rejects.toThrow('Unsupported image format')
    const [[uploadKey]] = mockRead.mock.calls
    expect(mockDelete).toHaveBeenCalledWith(uploadKey)
  })

  it('keeps the staged upload after a storage error, for a retry', async () => {
    mockPut.mockRejectedValueOnce(new Error('network down'))
    const errorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    await expect(
      uploadStaged(await imageFile('jpeg', 'IMG_0001.JPG'))
    ).rejects.toThrow('network down')
    expect(mockDelete).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('deletes the staged upload when it fails to decode', async () => {
    const bytes = Buffer.from(
      await (await imageFile('jpeg', 'IMG_0001.JPG')).arrayBuffer()
    )
    const warnSpy = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => {})

    await expect(
      uploadStaged(
        new File(
          [new Uint8Array(bytes.subarray(0, bytes.length / 2))],
          'cut.jpg',
          { type: 'image/jpeg' }
        )
      )
    ).rejects.toThrow('"cut.jpg" couldn\'t be processed')
    const [[uploadKey]] = mockRead.mock.calls
    expect(mockDelete).toHaveBeenCalledWith(uploadKey)
    warnSpy.mockRestore()
  })

  it('keeps the staged upload when normalizing runs out of memory', async () => {
    jest
      .mocked(normalizeOriginal)
      .mockRejectedValueOnce(
        new Error('vips_tracked_malloc: out of memory')
      )
    const errorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {})

    await expect(
      uploadStaged(await imageFile('jpeg', 'IMG_0001.JPG'))
    ).rejects.toThrow('Try saving again')
    expect(mockDelete).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('refuses an upload id that is not a UUID, without reading', async () => {
    await expect(
      uploadFile({ uploadId: '../images/x', filename: 'a.jpg' })
    ).rejects.toThrow('add the image again')
    expect(mockRead).not.toHaveBeenCalled()
  })

  it('refuses an upload that is no longer in storage', async () => {
    await expect(
      uploadFile({
        uploadId: crypto.randomUUID(),
        filename: 'a.jpg'
      })
    ).rejects.toThrow('add the image again')
    expect(mockPut).not.toHaveBeenCalled()
  })

  it('refuses an upload over the size limit without downloading it', async () => {
    mockRead.mockRejectedValueOnce(
      new StoredFileTooLargeError(MAX_UPLOAD_FILE_SIZE + 1)
    )
    await expect(
      uploadFile({
        uploadId: crypto.randomUUID(),
        filename: 'big.jpg'
      })
    ).rejects.toThrow(
      '"big.jpg" is too large. Choose a file under 10 MB'
    )
    expect(mockRead).toHaveBeenCalledWith(expect.any(String), {
      maxBytes: MAX_UPLOAD_FILE_SIZE
    })
    expect(mockPut).not.toHaveBeenCalled()
  })
})

describe('deleteStagedUpload', () => {
  it('logs a failed delete instead of throwing', async () => {
    mockDelete.mockRejectedValueOnce(new Error('network'))
    const errorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    await expect(
      deleteStagedUpload(crypto.randomUUID())
    ).resolves.toBeUndefined()
    errorSpy.mockRestore()
  })
})

describe('createImageUpload', () => {
  beforeEach(() => {
    mockCreateToken.mockReset()
    mockCreateToken.mockResolvedValue('client-token')
    mockList.mockReset()
    jest.mocked(after).mockReset()
  })

  it('issues an id and a token scoped to uploads/{id}', async () => {
    const res = await createImageUpload()
    if (!res.ok) throw new Error(res.message)

    expect(res).toEqual({
      ok: true,
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      key: `uploads/${res.id}`,
      token: 'client-token'
    })
    expect(mockCreateToken).toHaveBeenCalledWith(
      `uploads/${res.id}`,
      {
        maxBytes: MAX_UPLOAD_FILE_SIZE,
        contentTypes: [
          'image/jpeg',
          'image/png',
          'image/webp',
          'image/gif'
        ],
        validUntil: expect.any(Number)
      }
    )
  })

  it('allows SVG only when asked', async () => {
    await createImageUpload({ isSvgAllowed: true })
    expect(mockCreateToken.mock.calls[0]?.[1].contentTypes).toContain(
      'image/svg+xml'
    )
  })

  it('sweeps stale uploads after responding, in batched deletes', async () => {
    const old = Array.from(
      { length: 150 },
      (_, i) => `uploads/old-${i}`
    )
    mockList.mockImplementation(async function* () {
      yield* old
    })
    const now = Date.now()
    await createImageUpload()

    const sweep = jest.mocked(after).mock
      .calls[0]?.[0] as () => Promise<void>
    jest.spyOn(console, 'info').mockImplementationOnce(() => {})
    await sweep()
    const [prefix, { uploadedBefore }] = mockList.mock.calls[0]!
    expect(prefix).toBe('uploads/')
    expect(uploadedBefore.getTime()).toBeLessThanOrEqual(
      now - STALE_UPLOAD_AGE_MS + 1000
    )
    expect(mockDelete.mock.calls).toEqual([
      [old.slice(0, 100)],
      [old.slice(100)]
    ])
  })

  it('retries a failed sweep on the next upload', async () => {
    // past the previous test's sweep interval
    const start = Date.now() + 60 * 60 * 1000
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(start)
    const errorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    mockList.mockImplementationOnce(async function* () {
      yield* []
      throw new Error('storage down')
    })
    mockList.mockImplementationOnce(async function* () {
      yield 'uploads/old'
    })
    const sweeps = jest.mocked(after).mock.calls

    await createImageUpload()
    await (sweeps[0]?.[0] as () => Promise<void>)()
    nowSpy.mockReturnValue(start + 1000)
    await createImageUpload()
    jest.spyOn(console, 'info').mockImplementationOnce(() => {})
    await (sweeps[1]?.[0] as () => Promise<void>)()

    expect(mockList).toHaveBeenCalledTimes(2)
    expect(mockDelete).toHaveBeenCalledWith(['uploads/old'])
    nowSpy.mockRestore()
    errorSpy.mockRestore()
  })
})

describe('deleteImageFile', () => {
  beforeEach(() => mockDelete.mockReset())

  const id = '3fa85f64-5717-4562-b3fc-2c963f66afa6'

  // variants go in one batched call
  const deletedKeys = () =>
    mockDelete.mock.calls.flatMap(([keys]) => keys as string[])

  it('deletes the original derived from the id and format', async () => {
    await deleteImageFile({
      id,
      format: 'png',
      url: 'https://anywhere.example/old.png'
    })
    expect(mockDelete).toHaveBeenCalledWith(`images/${id}.png`)
    expect(deletedKeys()).toEqual(
      expect.arrayContaining(
        VARIANT_WIDTHS.map(
          (width) => `images/${id}_v${VARIANT_VERSION}_${width}.webp`
        )
      )
    )
  })

  it('deletes an older row by its stored url on the active provider', async () => {
    await deleteImageFile({
      id,
      url: 'https://bucket.public.blob.vercel-storage.com/images/IMG%200001.jpg'
    })
    expect(mockDelete).toHaveBeenCalledWith('images/IMG 0001.jpg')
  })

  it('leaves a file on another host alone', async () => {
    await deleteImageFile({
      id,
      url: 'https://other-host.example/images/photo.jpg'
    })
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('deletes every known variant version', async () => {
    await deleteImageFile({
      id,
      format: 'png',
      variantVersion: VARIANT_VERSION,
      url: 'https://anywhere.example/old.png'
    })
    const keys = deletedKeys()
    for (const version of VARIANT_VERSIONS) {
      for (const width of variantWidths(version)) {
        expect(keys).toContain(
          `images/${id}_v${version}_${width}.webp`
        )
      }
    }
    // v1 had no 192
    expect(keys).not.toContain(`images/${id}_v1_192.webp`)
  })

  it("deletes a newer row's unknown version too", async () => {
    const newer = VARIANT_VERSION + 1
    await deleteImageFile({
      id,
      format: 'png',
      variantVersion: newer,
      url: 'https://anywhere.example/old.png'
    })
    expect(deletedKeys()).toContain(`images/${id}_v${newer}_640.webp`)
  })

  it('logs storage errors instead of throwing', async () => {
    mockDelete.mockRejectedValueOnce(new Error('S3 error'))
    const errorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    await expect(
      deleteImageFile({
        id,
        format: 'jpeg',
        url: 'https://x.example/a'
      })
    ).resolves.toBeUndefined()
    errorSpy.mockRestore()
  })
})

describe('deleteOrphanedOriginal', () => {
  beforeEach(() => mockDelete.mockReset())

  it('deletes only the original under that format', async () => {
    const id = crypto.randomUUID()
    await deleteOrphanedOriginal(id.toUpperCase(), 'jpeg')
    expect(mockDelete.mock.calls).toEqual([[`images/${id}.jpg`]])
  })

  it('ignores an id that is not a UUID', async () => {
    await deleteOrphanedOriginal('../x', 'jpeg')
    expect(mockDelete).not.toHaveBeenCalled()
  })
})
