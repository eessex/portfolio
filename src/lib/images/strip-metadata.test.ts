/** @jest-environment node */
import sharp from 'sharp'

import {
  copyKeptExif,
  isAnimatedPng,
  MalformedImageError,
  rebuildExif,
  stripGifMetadata,
  stripJpegMetadata,
  stripPngMetadata,
  stripWebpMetadata
} from '@/lib/images/strip-metadata'

const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/">XMPTEST</x:xmpmeta>'

const exif = {
  IFD0: {
    Artist: 'Ada Lovelace',
    Copyright: '(c) Ada Lovelace',
    Make: 'CameraCo',
    Model: 'X1'
  },
  IFD2: { BodySerialNumber: 'SN12345' },
  IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 26/1 46/1' }
}

function base(channels: 3 | 4 = 3) {
  return sharp({
    create: {
      width: 900,
      height: 700,
      channels,
      background: { r: 200, g: 100, b: 50, alpha: 1 }
    }
  })
}

async function taggedJpeg() {
  return base()
    .withExif(exif)
    .withMetadata({ orientation: 6, density: 300 })
    .withXmp(XMP)
    .jpeg()
    .toBuffer()
}

async function taggedPng() {
  return base(4)
    .withExif(exif)
    .withMetadata({ density: 300 })
    .withXmp(XMP)
    .png()
    .toBuffer()
}

// IFD0 tag ids, and whether it links an Exif or GPS sub-IFD
function ifd0Tags(tiff: Buffer) {
  const isLittle = tiff.toString('latin1', 0, 2) === 'II'
  const u16 = (at: number) =>
    isLittle ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at)
  const u32 = (at: number) =>
    isLittle ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at)
  const ifd = u32(4)
  const tags = Array.from({ length: u16(ifd) }, (_, i) =>
    u16(ifd + 2 + i * 12)
  )
  const next = u32(ifd + 2 + tags.length * 12)
  return { tags, next }
}

// exif in sharp's metadata starts with "Exif\0\0"
const tiffOf = (exifBuffer?: Buffer) => exifBuffer!.subarray(6)

const ORIENTATION = 0x0112
const ARTIST = 0x013b
const COPYRIGHT = 0x8298
const MAKE = 0x010f
const EXIF_IFD = 0x8769
const GPS_IFD = 0x8825

describe('stripJpegMetadata', () => {
  it('keeps the pixels, rotation, DPI, artist and copyright', async () => {
    const input = await taggedJpeg()
    const output = stripJpegMetadata(input)

    const [before, after] = await Promise.all([
      sharp(input).raw().toBuffer(),
      sharp(output).raw().toBuffer()
    ])
    expect(after.equals(before)).toBe(true)
    const meta = await sharp(output).metadata()
    expect(meta.orientation).toBe(6)
    expect(meta.density).toBe(300)
    const { tags, next } = ifd0Tags(tiffOf(meta.exif))
    expect(tags).toEqual(
      expect.arrayContaining([ORIENTATION, ARTIST, COPYRIGHT])
    )
    expect(next).toBe(0)
    expect(output.includes('Ada Lovelace')).toBe(true)
  })

  it('drops GPS, serials, the camera, XMP and comments', async () => {
    const input = await taggedJpeg()
    expect(input.includes('SN12345')).toBe(true)

    const output = stripJpegMetadata(input)

    const meta = await sharp(output).metadata()
    const { tags } = ifd0Tags(tiffOf(meta.exif))
    expect(tags).not.toContain(GPS_IFD)
    expect(tags).not.toContain(EXIF_IFD)
    expect(tags).not.toContain(MAKE)
    expect(meta.xmp).toBeUndefined()
    expect(output.includes('SN12345')).toBe(false)
    expect(output.includes('CameraCo')).toBe(false)
    expect(output.includes('XMPTEST')).toBe(false)
  })

  it('drops a comment and anything after the image', async () => {
    const input = await base().jpeg().toBuffer()
    const comment = Buffer.from([
      0xff,
      0xfe,
      0x00,
      0x0a,
      ...Buffer.from('SECRET!!')
    ])
    const withComment = Buffer.concat([
      input.subarray(0, 2),
      comment,
      input.subarray(2),
      Buffer.from('TRAILING')
    ])

    const output = stripJpegMetadata(withComment)

    expect(output.includes('SECRET')).toBe(false)
    expect(output.includes('TRAILING')).toBe(false)
    expect(output.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]))
    await expect(sharp(output).raw().toBuffer()).resolves.toBeTruthy()
  })

  it('keeps a progressive scan intact', async () => {
    const input = await base()
      .withExif(exif)
      .jpeg({ progressive: true })
      .toBuffer()

    const output = stripJpegMetadata(input)

    const [before, after] = await Promise.all([
      sharp(input).raw().toBuffer(),
      sharp(output).raw().toBuffer()
    ])
    expect(after.equals(before)).toBe(true)
  })

  it('keeps the colour profile', async () => {
    const input = await base()
      .withIccProfile('p3')
      .withExif(exif)
      .jpeg()
      .toBuffer()

    const meta = await sharp(stripJpegMetadata(input)).metadata()

    expect(meta.icc).toBeDefined()
  })

  it('refuses a truncated file', async () => {
    const input = await taggedJpeg()
    expect(() => stripJpegMetadata(input.subarray(0, 200))).toThrow(
      MalformedImageError
    )
  })
})

describe('stripPngMetadata', () => {
  it('keeps the pixels and DPI, and drops XMP, text and the camera', async () => {
    const input = await taggedPng()

    const output = stripPngMetadata(input)

    const [before, after] = await Promise.all([
      sharp(input).raw().toBuffer(),
      sharp(output).raw().toBuffer()
    ])
    expect(after.equals(before)).toBe(true)
    const meta = await sharp(output).metadata()
    expect(meta.density).toBe(300)
    expect(meta.xmp).toBeUndefined()
    expect(output.includes('XMPTEST')).toBe(false)
    expect(output.includes('SN12345')).toBe(false)
    expect(output.includes('CameraCo')).toBe(false)
  })

  it('refuses a file with no IEND', async () => {
    const input = await taggedPng()
    expect(() => stripPngMetadata(input.subarray(0, 60))).toThrow(
      MalformedImageError
    )
  })
})

describe('isAnimatedPng', () => {
  it('is false for a still PNG and for other formats', async () => {
    expect(isAnimatedPng(await taggedPng())).toBe(false)
    expect(isAnimatedPng(await taggedJpeg())).toBe(false)
  })
})

// two frames that differ, so neither encoder merges them
async function animation(format: 'gif' | 'webp') {
  const frames = Buffer.concat(
    await Promise.all(
      ['#c63', '#36c'].map((background) =>
        sharp({
          create: { width: 90, height: 70, channels: 3, background }
        })
          .raw()
          .toBuffer()
      )
    )
  )
  const pipeline = sharp(frames, {
    raw: { width: 90, height: 140, channels: 3, pageHeight: 70 }
  }).withExif(exif)
  return format === 'gif'
    ? pipeline.gif({ loop: 3 }).toBuffer()
    : pipeline.withXmp(XMP).webp().toBuffer()
}

describe('stripGifMetadata', () => {
  it('keeps the frames and looping, and drops comments and XMP', async () => {
    const input = await animation('gif')
    const xmpApp = Buffer.concat([
      Buffer.from([0x21, 0xff, 11]),
      Buffer.from('XMP DataXMP', 'latin1'),
      Buffer.from([7]),
      Buffer.from('XMPTEST'),
      Buffer.from([0])
    ])
    const comment = Buffer.from([0x21, 0xfe, 2, 0x68, 0x69, 0])
    const tagged = Buffer.concat([
      input.subarray(0, -1),
      xmpApp,
      comment,
      input.subarray(-1)
    ])

    const output = stripGifMetadata(tagged)

    expect(output.includes('XMPTEST')).toBe(false)
    expect(output.equals(input)).toBe(true)
    const meta = await sharp(output).metadata()
    expect(meta.pages).toBe(2)
  })

  it('refuses a truncated file', async () => {
    const input = await animation('gif')
    expect(() => stripGifMetadata(input.subarray(0, 40))).toThrow(
      MalformedImageError
    )
  })
})

describe('stripWebpMetadata', () => {
  it('keeps the frames, and drops EXIF and XMP', async () => {
    const input = await animation('webp')
    const before = await sharp(input, { animated: true })
      .raw()
      .toBuffer()

    const output = stripWebpMetadata(input)

    expect(output.includes('SN12345')).toBe(false)
    expect(output.includes('XMPTEST')).toBe(false)
    const meta = await sharp(output).metadata()
    expect(meta.pages).toBe(2)
    expect(meta.exif).toBeUndefined()
    expect(meta.xmp).toBeUndefined()
    const after = await sharp(output, { animated: true })
      .raw()
      .toBuffer()
    expect(after.equals(before)).toBe(true)
  })

  it('refuses a truncated file', async () => {
    const input = await animation('webp')
    expect(() => stripWebpMetadata(input.subarray(0, 40))).toThrow(
      MalformedImageError
    )
  })
})

describe('rebuildExif', () => {
  it('drops the orientation when asked', async () => {
    const meta = await sharp(await taggedJpeg()).metadata()

    const rebuilt = rebuildExif(tiffOf(meta.exif), {
      isOrientationDropped: true
    })!

    const { tags } = ifd0Tags(rebuilt)
    expect(tags).not.toContain(ORIENTATION)
    expect(tags).toEqual(expect.arrayContaining([ARTIST, COPYRIGHT]))
  })

  it('returns nothing when no kept tag is left', () => {
    // little-endian, IFD0 with one entry: Make, ASCII "Ab"
    const tiff = Buffer.from([
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00,
      0x0f, 0x01, 0x02, 0x00, 0x03, 0x00, 0x00, 0x00, 0x41, 0x62,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00
    ])

    expect(rebuildExif(tiff)).toBeUndefined()
  })
})

describe('copyKeptExif', () => {
  it('leaves a re-encode alone when the source EXIF is malformed', async () => {
    const encode = await base().jpeg().toBuffer()
    // big-endian, one Artist entry whose value is past the end
    const tiff = Buffer.from([
      0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01,
      0x01, 0x3b, 0x00, 0x02, 0x00, 0x00, 0x00, 0x14, 0x00, 0x00,
      0xff, 0xff, 0x00, 0x00, 0x00, 0x00
    ])
    const data = Buffer.concat([
      Buffer.from('Exif\0\0', 'latin1'),
      tiff
    ])
    const app1 = Buffer.from([0xff, 0xe1, 0, 0])
    app1.writeUInt16BE(data.length + 2, 2)
    const source = Buffer.concat([
      encode.subarray(0, 2),
      app1,
      data,
      encode.subarray(2)
    ])

    expect(copyKeptExif(source, encode)).toBe(encode)
  })

  it('gives a re-encode the artist and copyright, without rotation', async () => {
    const source = await taggedJpeg()
    const encode = await sharp(source).autoOrient().jpeg().toBuffer()

    const output = copyKeptExif(source, encode)

    const meta = await sharp(output).metadata()
    expect(meta.orientation).toBeUndefined()
    expect(meta.width).toBe(700)
    expect(output.includes('Ada Lovelace')).toBe(true)
    expect(output.includes('SN12345')).toBe(false)
  })
})
