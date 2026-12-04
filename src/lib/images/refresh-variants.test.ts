/** @jest-environment node */
import { revalidateTag } from 'next/cache'
import { after } from 'next/server'

import { sql } from '@/lib/db'
import {
  MAX_REFRESH_WAIT_MS,
  refreshImageVariants,
  scheduleVariantRefresh
} from '@/lib/images/refresh-variants'
import {
  IMAGE_CACHE_TAGS,
  VARIANT_VERSION,
  VARIANT_WIDTHS
} from '@/lib/images/util'
import { generateImageVariants } from '@/lib/images/variants'

jest.mock('next/cache')

jest.mock('@/lib/db', () => ({
  sql: jest.fn()
}))
const mockSql = jest.mocked(sql)

jest.mock('@/lib/images/variants', () => ({
  generateImageVariants: jest.fn()
}))
const mockGenerate = jest.mocked(generateImageVariants)

const mockRead = jest.fn()
const mockDelete = jest.fn()
jest.mock('@/lib/storage', () => ({
  storageAdapter: () => ({ read: mockRead, delete: mockDelete })
}))

const id = '3fa85f64-5717-4562-b3fc-2c963f66afa6'
const variants = {
  blurDataUrl: 'data:image/webp;base64,AAAA',
  variantVersion: VARIANT_VERSION,
  width: 1000,
  height: 500
}

beforeEach(() => {
  jest.clearAllMocks()
  ranCount = 0
  mockRead.mockResolvedValue(Buffer.from('original'))
  mockGenerate.mockResolvedValue(variants)
})

describe('refreshImageVariants', () => {
  it('rewrites the variants from the stored original', async () => {
    mockSql.mockResolvedValueOnce([{ id }])

    await refreshImageVariants({ id, format: 'jpeg' })

    expect(mockRead).toHaveBeenCalledWith(`images/${id}.jpg`)
    expect(mockGenerate).toHaveBeenCalledWith(
      id,
      Buffer.from('original')
    )
    expect(mockSql.mock.calls[0]).toEqual(
      expect.arrayContaining([
        variants.blurDataUrl,
        VARIANT_VERSION,
        variants.width,
        variants.height,
        2,
        id
      ])
    )
    for (const tag of IMAGE_CACHE_TAGS) {
      expect(revalidateTag).toHaveBeenCalledWith(tag, { expire: 0 })
    }
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('deletes the new files when the image was deleted meanwhile', async () => {
    mockSql.mockResolvedValueOnce([]).mockResolvedValueOnce([])

    await refreshImageVariants({ id, format: 'jpeg' })

    for (const width of VARIANT_WIDTHS) {
      expect(mockDelete).toHaveBeenCalledWith(
        `images/${id}_v${VARIANT_VERSION}_${width}.webp`
      )
    }
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('keeps the files when a newer version already holds the row', async () => {
    mockSql.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id }])

    await refreshImageVariants({ id, format: 'jpeg' })

    expect(mockDelete).not.toHaveBeenCalled()
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('logs a missing original instead of throwing', async () => {
    mockRead.mockResolvedValueOnce(undefined)
    const errorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {})

    await expect(
      refreshImageVariants({ id, format: 'jpeg' })
    ).resolves.toBeUndefined()
    expect(mockGenerate).not.toHaveBeenCalled()
    expect(mockSql).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})

describe('scheduleVariantRefresh', () => {
  it('runs refreshes after the response, one at a time', async () => {
    mockSql.mockResolvedValue([{ id }])
    const order: string[] = []
    let release = () => {}
    mockGenerate
      .mockImplementationOnce(async (imageId) => {
        order.push(`start ${imageId}`)
        await new Promise<void>((resolve) => (release = resolve))
        order.push(`end ${imageId}`)
        return variants
      })
      .mockImplementationOnce(async (imageId) => {
        order.push(`start ${imageId}`)
        return variants
      })

    scheduleVariantRefresh({ id: 'a', format: 'jpeg' })
    scheduleVariantRefresh({ id: 'b', format: 'jpeg' })
    expect(mockGenerate).not.toHaveBeenCalled()

    const [first, second] = jest
      .mocked(after)
      .mock.calls.map(([task]) => (task as () => Promise<void>)())
    await new Promise((resolve) => setImmediate(resolve))
    expect(order).toEqual(['start a'])
    release()
    await Promise.all([first, second])
    expect(order).toEqual(['start a', 'end a', 'start b'])
  })

  it('skips an image already queued, until its refresh ends', async () => {
    mockSql.mockResolvedValue([{ id }])

    scheduleVariantRefresh({ id, format: 'jpeg' })
    scheduleVariantRefresh({ id, format: 'jpeg' })
    expect(after).toHaveBeenCalledTimes(1)

    await runScheduled()
    expect(mockGenerate).toHaveBeenCalledTimes(1)

    scheduleVariantRefresh({ id, format: 'jpeg' })
    expect(after).toHaveBeenCalledTimes(2)
    await runScheduled()
  })

  it('drops a refresh that waited too long, for a later save', async () => {
    const warnSpy = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => {})
    const now = jest.spyOn(Date, 'now')
    now.mockReturnValueOnce(0)
    now.mockReturnValueOnce(MAX_REFRESH_WAIT_MS + 1)

    scheduleVariantRefresh({ id, format: 'jpeg' })
    await runScheduled()

    expect(mockGenerate).not.toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalled()
    now.mockRestore()
    warnSpy.mockRestore()

    // not held: the next save queues it again
    scheduleVariantRefresh({ id, format: 'jpeg' })
    expect(after).toHaveBeenCalledTimes(2)
    await runScheduled()
  })

  it("doesn't hold an image whose after() failed", () => {
    jest.mocked(after).mockImplementationOnce(() => {
      throw new Error('outside a request')
    })

    expect(() =>
      scheduleVariantRefresh({ id, format: 'jpeg' })
    ).toThrow()
    jest.mocked(after).mockClear()
    scheduleVariantRefresh({ id, format: 'jpeg' })
    expect(after).toHaveBeenCalledTimes(1)
    return runScheduled()
  })
})

/** Runs the after() tasks not yet run, as the response's end would. */
let ranCount = 0
async function runScheduled() {
  const calls = jest.mocked(after).mock.calls.slice(ranCount)
  ranCount += calls.length
  await Promise.all(
    calls.map(([task]) => (task as () => Promise<void>)())
  )
}
