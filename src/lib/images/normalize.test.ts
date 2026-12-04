/** @jest-environment node */
import { crc32 } from 'node:zlib'

import sharp from 'sharp'

import {
  isUnreadableImageError,
  MAX_ORIGINAL_EDGE,
  normalizeOriginal
} from '@/lib/images/normalize'
import type { ImageFormat } from '@/lib/images/schemas/db'
import { MalformedImageError } from '@/lib/images/strip-metadata'
import { MIN_SHORT_EDGE } from '@/lib/images/util'

// a gradient with grain, which compresses like a photo: well as a
// JPEG, badly as a PNG
async function photo(
  width: number,
  height: number,
  channels: 3 | 4 = 3
) {
  const pixels = Buffer.alloc(width * height * channels)
  let seed = 1
  for (let i = 0; i < pixels.length; i++) {
    if (channels === 4 && i % 4 === 3) {
      pixels[i] = 255
      continue
    }
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    const x = Math.floor(i / channels) % width
    pixels[i] = Math.min(
      255,
      Math.floor((x / width) * 200) + (seed % 40)
    )
  }
  return sharp(pixels, { raw: { width, height, channels } })
}

function pngChunks(png: Buffer) {
  const chunks: { type: string; data: Buffer }[] = []
  let at = 8
  while (at < png.length) {
    const length = png.readUInt32BE(at)
    chunks.push({
      type: png.toString('latin1', at + 4, at + 8),
      data: png.subarray(at + 8, at + 8 + length)
    })
    at += 12 + length
  }
  return chunks
}

function pngChunk(type: string, data: Buffer) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])))
  return Buffer.concat([head, data, crc])
}

function frameControl(
  sequence: number,
  width: number,
  height: number
) {
  const data = Buffer.alloc(26)
  data.writeUInt32BE(sequence, 0)
  data.writeUInt32BE(width, 4)
  data.writeUInt32BE(height, 8)
  data.writeUInt16BE(1, 20) // delay 1/10 s
  data.writeUInt16BE(10, 22)
  return pngChunk('fcTL', data)
}

// sharp can't write an APNG, so two PNGs' image data become frames
async function apng(width: number, height: number) {
  const [first, second] = await Promise.all(
    ['#f00', '#00f'].map((background) =>
      sharp({ create: { width, height, channels: 3, background } })
        .png()
        .toBuffer()
    )
  )
  const ihdr = pngChunks(first!).find((c) => c.type === 'IHDR')!
  const idat = (png: Buffer) =>
    Buffer.concat(
      pngChunks(png)
        .filter((c) => c.type === 'IDAT')
        .map((c) => c.data)
    )
  const animation = Buffer.alloc(8)
  animation.writeUInt32BE(2, 0)
  return Buffer.concat([
    first!.subarray(0, 8),
    pngChunk('IHDR', ihdr.data),
    pngChunk('acTL', animation),
    frameControl(0, width, height),
    pngChunk('IDAT', idat(first!)),
    frameControl(1, width, height),
    pngChunk(
      'fdAT',
      Buffer.concat([Buffer.from([0, 0, 0, 2]), idat(second!)])
    ),
    pngChunk('tEXt', Buffer.from('Comment\0SECRET', 'latin1')),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

// an APP1 EXIF segment whose Artist value points past its end
function withBrokenExif(jpeg: Buffer) {
  const tiff = Buffer.from([
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01,
    0x3b, 0x00, 0x02, 0x00, 0x00, 0x00, 0x14, 0x00, 0x00, 0xff, 0xff,
    0x00, 0x00, 0x00, 0x00
  ])
  const data = Buffer.concat([
    Buffer.from('Exif\0\0', 'latin1'),
    tiff
  ])
  const head = Buffer.from([0xff, 0xe1, 0, 0])
  head.writeUInt16BE(data.length + 2, 2)
  return Buffer.concat([
    jpeg.subarray(0, 2),
    head,
    data,
    jpeg.subarray(2)
  ])
}

async function normalize(bytes: Buffer, format: ImageFormat) {
  const { autoOrient } = await sharp(bytes).metadata()
  return normalizeOriginal(bytes, {
    bytes,
    format,
    width: autoOrient.width,
    height: autoOrient.height
  })
}

describe('normalizeOriginal', () => {
  it('stores an opaque PNG photo as a JPEG', async () => {
    const input = await (await photo(800, 600)).png().toBuffer()

    const res = await normalize(input, 'png')

    expect(res).toMatchObject({
      format: 'jpeg',
      width: 800,
      height: 600
    })
    expect((await sharp(res.bytes).metadata()).format).toBe('jpeg')
    expect(res.bytes.length).toBeLessThan(input.length)
  })

  it('stores an opaque PNG with an unused alpha channel as a JPEG', async () => {
    const input = await (await photo(800, 600, 4)).png().toBuffer()

    const res = await normalize(input, 'png')

    expect(res.format).toBe('jpeg')
  })

  it('keeps a transparent PNG a PNG, stripped', async () => {
    const input = await sharp({
      create: {
        width: 800,
        height: 600,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0.5 }
      }
    })
      .withExif({ IFD0: { Make: 'CameraCo' } })
      .png()
      .toBuffer()

    const res = await normalize(input, 'png')

    expect(res.format).toBe('png')
    expect(res.bytes.includes('CameraCo')).toBe(false)
  })

  it('makes a transparent WebP a PNG', async () => {
    const input = await sharp({
      create: {
        width: 800,
        height: 600,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0.5 }
      }
    })
      .webp()
      .toBuffer()

    const res = await normalize(input, 'webp')

    expect(res.format).toBe('png')
    expect((await sharp(res.bytes).metadata()).hasAlpha).toBe(true)
  })

  it('makes an opaque WebP a JPEG, even when larger', async () => {
    const input = await (await photo(800, 600))
      .webp({ quality: 10 })
      .toBuffer()

    const res = await normalize(input, 'webp')

    expect(res.format).toBe('jpeg')
  })

  it('caps the long edge, keeping the aspect', async () => {
    const input = await sharp({
      create: {
        width: 5000,
        height: 2500,
        channels: 3,
        background: '#888'
      }
    })
      .jpeg()
      .toBuffer()

    const res = await normalize(input, 'jpeg')

    expect(res).toMatchObject({
      format: 'jpeg',
      width: MAX_ORIGINAL_EDGE,
      height: MAX_ORIGINAL_EDGE / 2
    })
  })

  it('keeps a JPEG upload smaller than its re-encode, stripped', async () => {
    const input = await (
      await photo(800, 600)
    )
      .withExif({
        IFD0: { Make: 'CameraCo' },
        IFD2: { BodySerialNumber: 'SN12345' }
      })
      .jpeg({ quality: 40 })
      .toBuffer()
    const before = await sharp(input).raw().toBuffer()

    const res = await normalize(input, 'jpeg')

    expect(res.format).toBe('jpeg')
    expect(res.bytes.includes('SN12345')).toBe(false)
    const after = await sharp(res.bytes).raw().toBuffer()
    expect(after.equals(before)).toBe(true)
  })

  it('bakes the rotation into a re-encode, leaving no Orientation tag', async () => {
    const input = await (
      await photo(800, 600)
    )
      .withMetadata({ orientation: 6 })
      .withExif({ IFD0: { Artist: 'Ada Lovelace' } })
      .webp()
      .toBuffer()

    const res = await normalize(input, 'webp')

    const meta = await sharp(res.bytes).metadata()
    expect(res).toMatchObject({
      format: 'jpeg',
      width: 600,
      height: 800
    })
    expect(meta.width).toBe(600)
    expect(meta.orientation).toBeUndefined()
  })

  it('keeps a Display P3 profile on a re-encode', async () => {
    const input = await (await photo(800, 600))
      .withIccProfile('p3')
      .png()
      .toBuffer()

    const res = await normalize(input, 'png')

    expect(res.format).toBe('jpeg')
    const [before, after] = await Promise.all([
      sharp(input).metadata(),
      sharp(res.bytes).metadata()
    ])
    expect(after.icc?.equals(before.icc!)).toBe(true)
  })

  it("keeps a panorama's short edge at the upload minimum", async () => {
    const input = await sharp({
      create: {
        width: 8000,
        height: 800,
        channels: 3,
        background: '#888'
      }
    })
      .jpeg()
      .toBuffer()

    const res = await normalize(input, 'jpeg')

    expect(res).toMatchObject({
      format: 'jpeg',
      width: 6000,
      height: MIN_SHORT_EDGE
    })
  })

  it('leaves a panorama already at the short-edge minimum its size', async () => {
    const input = await sharp({
      create: {
        width: 6000,
        height: MIN_SHORT_EDGE,
        channels: 3,
        background: '#888'
      }
    })
      .jpeg()
      .toBuffer()

    const res = await normalize(input, 'jpeg')

    expect(res).toMatchObject({ width: 6000, height: MIN_SHORT_EDGE })
  })

  it('converts a CMYK JPEG even when its own bytes are smaller', async () => {
    const input = await (await photo(800, 600))
      .toColourspace('cmyk')
      .jpeg({ quality: 30 })
      .toBuffer()
    expect((await sharp(input).metadata()).space).toBe('cmyk')

    const res = await normalize(input, 'jpeg')

    expect(res.format).toBe('jpeg')
    expect((await sharp(res.bytes).metadata()).space).toBe('srgb')
  })

  it('drops malformed EXIF rather than refusing the file', async () => {
    const input = withBrokenExif(
      await (await photo(800, 600)).jpeg({ quality: 95 }).toBuffer()
    )

    const res = await normalize(input, 'jpeg')

    expect(res.format).toBe('jpeg')
    expect(res.bytes.includes('Exif\0\0')).toBe(false)
  })

  it("keeps an animated PNG's frames, stripped", async () => {
    const input = await apng(800, 600)

    const res = await normalize(input, 'png')

    expect(res.format).toBe('png')
    expect(res.bytes.includes('acTL')).toBe(true)
    expect(res.bytes.includes('fdAT')).toBe(true)
    expect(res.bytes.includes('SECRET')).toBe(false)
  })

  it('stores a single-frame GIF as a still', async () => {
    const input = await (await photo(800, 600)).gif().toBuffer()

    const res = await normalize(input, 'gif')

    expect(res.format).toBe('jpeg')
  })

  it('keeps an animated GIF animated, without its comments', async () => {
    const frames = await (await photo(800, 1200)).raw().toBuffer()
    const input = await sharp(frames, {
      raw: { width: 800, height: 1200, channels: 3, pageHeight: 600 }
    })
      .gif()
      .toBuffer()
    // a comment extension before the trailer
    const comment = Buffer.concat([
      Buffer.from([0x21, 0xfe, 6]),
      Buffer.from('SECRET'),
      Buffer.from([0])
    ])
    const tagged = Buffer.concat([
      input.subarray(0, -1),
      comment,
      input.subarray(-1)
    ])

    const res = await normalize(tagged, 'gif')

    expect(res.format).toBe('gif')
    expect(res.bytes.includes('SECRET')).toBe(false)
    expect((await sharp(res.bytes).metadata()).pages).toBe(2)
  })

  it('keeps an animated WebP animated, without its EXIF', async () => {
    const frames = await (await photo(800, 1200)).raw().toBuffer()
    const input = await sharp(frames, {
      raw: { width: 800, height: 1200, channels: 3, pageHeight: 600 }
    })
      .withExif({ IFD0: { Make: 'CameraCo' } })
      .webp()
      .toBuffer()
    expect(input.includes('CameraCo')).toBe(true)

    const res = await normalize(input, 'webp')

    expect(res.format).toBe('webp')
    expect(res.bytes.includes('CameraCo')).toBe(false)
    const meta = await sharp(res.bytes).metadata()
    expect(meta.pages).toBe(2)
    expect(meta.exif).toBeUndefined()
  })
})

describe('isUnreadableImageError', () => {
  it('counts a truncated file as unreadable', async () => {
    const input = await (await photo(800, 600)).jpeg().toBuffer()
    const truncated = input.subarray(0, input.length / 2)

    const err = await normalize(truncated, 'jpeg').catch((e) => e)

    expect(isUnreadableImageError(err)).toBe(true)
  })

  it('counts a malformed file as unreadable', () => {
    expect(
      isUnreadableImageError(new MalformedImageError('bad'))
    ).toBe(true)
  })

  it('leaves a memory error to a retry', () => {
    expect(
      isUnreadableImageError(
        new Error('vips_tracked_malloc: out of memory')
      )
    ).toBe(false)
  })
})
