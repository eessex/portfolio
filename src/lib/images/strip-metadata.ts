/** Server-only: drops private metadata from an image without re-encoding it. */
import { crc32 } from 'node:zlib'

const ORIENTATION_TAG = 0x0112

// IFD0 tags kept
const KEPT_EXIF_TAGS = new Set([
  ORIENTATION_TAG,
  0x011a, // XResolution
  0x011b, // YResolution
  0x0128, // ResolutionUnit
  0x013b, // Artist
  0x8298 // Copyright
])

// bytes per value, by TIFF field type
const TYPE_SIZES: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8 // DOUBLE
}

export class MalformedImageError extends Error {}

function fail(message: string): never {
  throw new MalformedImageError(message)
}

export interface ExifOptions {
  /** for a re-encode, whose pixels already have the rotation in them */
  isOrientationDropped?: boolean
}

// malformed EXIF is dropped whole rather than failing the file
function keptExif(tiff: Buffer, options?: ExifOptions) {
  try {
    return rebuildExif(tiff, options)
  } catch {
    return undefined
  }
}

/**
 * A TIFF structure (EXIF's body) rebuilt with only the kept IFD0
 * tags, in the same byte order; undefined when none are left.
 */
export function rebuildExif(
  tiff: Buffer,
  { isOrientationDropped = false }: ExifOptions = {}
): Buffer | undefined {
  if (tiff.length < 8) fail('EXIF too short')
  const order = tiff.toString('latin1', 0, 2)
  if (order !== 'II' && order !== 'MM') fail('Bad EXIF byte order')
  const isLittle = order === 'II'
  const u16 = (at: number) =>
    isLittle ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at)
  const u32 = (at: number) =>
    isLittle ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at)
  if (u16(2) !== 42) fail('Bad EXIF magic')

  const ifd = u32(4)
  if (ifd + 2 > tiff.length) fail('EXIF IFD0 out of bounds')
  const count = u16(ifd)
  if (ifd + 2 + count * 12 > tiff.length) {
    fail('EXIF IFD0 entries out of bounds')
  }

  const kept: { entry: Buffer; value?: Buffer }[] = []
  for (let i = 0; i < count; i++) {
    const at = ifd + 2 + i * 12
    const tag = u16(at)
    if (!KEPT_EXIF_TAGS.has(tag)) continue
    if (isOrientationDropped && tag === ORIENTATION_TAG) continue
    const typeSize = TYPE_SIZES[u16(at + 2)]
    if (!typeSize) continue
    const size = typeSize * u32(at + 4)
    const entry = Buffer.from(tiff.subarray(at, at + 12))
    if (size <= 4) {
      kept.push({ entry })
      continue
    }
    const offset = u32(at + 8)
    if (offset + size > tiff.length) fail('EXIF value out of bounds')
    kept.push({ entry, value: tiff.subarray(offset, offset + size) })
  }
  if (kept.length === 0) return undefined

  // header, then IFD0 (no next IFD, so no thumbnail), then its values
  const ifdSize = 2 + kept.length * 12 + 4
  const parts: Buffer[] = []
  let dataOffset = 8 + ifdSize
  const header = Buffer.alloc(8 + ifdSize)
  header.write(order, 0, 'latin1')
  const w16 = (v: number, at: number) =>
    isLittle
      ? header.writeUInt16LE(v, at)
      : header.writeUInt16BE(v, at)
  const w32 = (v: number, at: number) =>
    isLittle
      ? header.writeUInt32LE(v, at)
      : header.writeUInt32BE(v, at)
  w16(42, 2)
  w32(8, 4)
  w16(kept.length, 8)
  kept.forEach(({ entry, value }, i) => {
    const at = 10 + i * 12
    entry.copy(header, at)
    if (!value) return
    w32(dataOffset, at + 8)
    // values start on a word boundary
    const padded =
      value.length % 2
        ? Buffer.concat([value, Buffer.alloc(1)])
        : value
    parts.push(padded)
    dataOffset += padded.length
  })
  // next IFD offset stays 0
  return Buffer.concat([header, ...parts])
}

const EXIF_HEADER = Buffer.from('Exif\0\0', 'latin1')
const ICC_HEADER = Buffer.from('ICC_PROFILE\0', 'latin1')
const JFIF_HEADER = Buffer.from('JFIF\0', 'latin1')
const ADOBE_HEADER = Buffer.from('Adobe', 'latin1')

const SOI = 0xd8
const EOI = 0xd9
const SOS = 0xda
const APP0 = 0xe0
const APP1 = 0xe1
const APP2 = 0xe2
const APP14 = 0xee
const COM = 0xfe

function startsWith(data: Buffer, prefix: Buffer) {
  return (
    data.length >= prefix.length &&
    data.subarray(0, prefix.length).equals(prefix)
  )
}

function jpegSegment(marker: number, data: Buffer) {
  if (data.length + 2 > 0xffff) fail('JPEG segment too long')
  const head = Buffer.alloc(4)
  head[0] = 0xff
  head[1] = marker
  head.writeUInt16BE(data.length + 2, 2)
  return Buffer.concat([head, data])
}

// APPn segments kept: JFIF, the ICC profile, Adobe's colour transform
function keptAppSegment(
  marker: number,
  data: Buffer,
  options: ExifOptions
): Buffer | undefined {
  if (marker === APP0 && startsWith(data, JFIF_HEADER)) {
    return jpegSegment(marker, data)
  }
  if (marker === APP2 && startsWith(data, ICC_HEADER)) {
    return jpegSegment(marker, data)
  }
  if (marker === APP14 && startsWith(data, ADOBE_HEADER)) {
    return jpegSegment(marker, data)
  }
  if (marker === APP1 && startsWith(data, EXIF_HEADER)) {
    const exif = keptExif(data.subarray(EXIF_HEADER.length), options)
    return exif
      ? jpegSegment(marker, Buffer.concat([EXIF_HEADER, exif]))
      : undefined
  }
  return undefined
}

/**
 * Index just past a scan's entropy-coded data: the next marker that
 * isn't a stuffed byte or a restart marker.
 */
function scanEnd(bytes: Buffer, from: number) {
  for (let i = from; i < bytes.length - 1; i++) {
    if (bytes[i] !== 0xff) continue
    const next = bytes[i + 1]!
    if (next === 0x00 || next === 0xff) continue
    if (next >= 0xd0 && next <= 0xd7) continue
    return i
  }
  fail('JPEG scan has no end')
}

/**
 * A JPEG with only the kept segments, up to its EOI: data after it
 * (MPF secondary images, gain maps) is dropped too.
 */
export function stripJpegMetadata(
  bytes: Buffer,
  options: ExifOptions = {}
): Buffer {
  if (bytes[0] !== 0xff || bytes[1] !== SOI) fail('Not a JPEG')
  const out: Buffer[] = [bytes.subarray(0, 2)]
  let at = 2
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) fail('Expected a JPEG marker')
    const marker = bytes[at + 1]
    if (marker === undefined) fail('JPEG ends mid-marker')
    // fill bytes before a marker
    if (marker === 0xff) {
      at++
      continue
    }
    if (marker === EOI) {
      out.push(bytes.subarray(at, at + 2))
      return Buffer.concat(out)
    }
    if (at + 4 > bytes.length) fail('JPEG segment out of bounds')
    const length = bytes.readUInt16BE(at + 2)
    const end = at + 2 + length
    if (length < 2 || end > bytes.length) {
      fail('JPEG segment out of bounds')
    }
    const isApp = marker >= APP0 && marker <= 0xef
    if (isApp) {
      const kept = keptAppSegment(
        marker,
        bytes.subarray(at + 4, end),
        options
      )
      if (kept) out.push(kept)
    } else if (marker !== COM) {
      out.push(bytes.subarray(at, end))
    }
    at = end
    if (marker === SOS) {
      const dataEnd = scanEnd(bytes, at)
      out.push(bytes.subarray(at, dataEnd))
      at = dataEnd
    }
  }
  fail('JPEG has no EOI')
}

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
])

// ancillary chunks that change how it displays or animates
const KEPT_PNG_CHUNKS = new Set([
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'cICP',
  'mDCV',
  'cLLI',
  'sBIT',
  'bKGD',
  'pHYs',
  'acTL',
  'fcTL',
  'fdAT'
])

function pngChunk(type: string, data: Buffer) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])))
  return Buffer.concat([head, data, crc])
}

/** A PNG with only critical and kept chunks; eXIf rebuilt. */
export function stripPngMetadata(bytes: Buffer): Buffer {
  if (!startsWith(bytes, PNG_SIGNATURE)) fail('Not a PNG')
  const out: Buffer[] = [PNG_SIGNATURE]
  let at = PNG_SIGNATURE.length
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at)
    const type = bytes.toString('latin1', at + 4, at + 8)
    const end = at + 12 + length
    if (end > bytes.length) fail('PNG chunk out of bounds')
    // uppercase first letter: critical, needed to decode
    const isCritical = type.charCodeAt(0) < 0x61
    if (isCritical || KEPT_PNG_CHUNKS.has(type)) {
      out.push(bytes.subarray(at, end))
    } else if (type === 'eXIf') {
      const exif = keptExif(bytes.subarray(at + 8, at + 8 + length))
      if (exif) out.push(pngChunk('eXIf', exif))
    }
    at = end
    if (type === 'IEND') return Buffer.concat(out)
  }
  fail('PNG has no IEND')
}

/** Whether a PNG is an APNG, which sharp reads as one frame. */
export function isAnimatedPng(bytes: Buffer) {
  if (!startsWith(bytes, PNG_SIGNATURE)) return false
  let at = PNG_SIGNATURE.length
  while (at + 8 <= bytes.length) {
    const type = bytes.toString('latin1', at + 4, at + 8)
    if (type === 'acTL') return true
    if (type === 'IDAT' || type === 'IEND') return false
    at += 12 + bytes.readUInt32BE(at)
  }
  return false
}

const GIF_EXTENSION = 0x21
const GIF_IMAGE = 0x2c
const GIF_TRAILER = 0x3b
const GIF_GRAPHIC_CONTROL = 0xf9
const GIF_PLAIN_TEXT = 0x01
const GIF_APPLICATION = 0xff
// application extensions that loop an animation
const KEPT_GIF_APPLICATIONS = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0'])

/** Index just past a run of GIF data sub-blocks. */
function gifSubBlocksEnd(bytes: Buffer, from: number) {
  let at = from
  while (at < bytes.length) {
    const size = bytes[at]!
    at += 1 + size
    if (size === 0) return at
  }
  fail('GIF sub-blocks out of bounds')
}

/** A GIF with only its frames, their timing and looping. */
export function stripGifMetadata(bytes: Buffer): Buffer {
  const signature = bytes.toString('latin1', 0, 6)
  if (signature !== 'GIF87a' && signature !== 'GIF89a') {
    fail('Not a GIF')
  }
  if (bytes.length < 13) fail('GIF too short')
  const screenFlags = bytes[10]!
  let at = 13
  if (screenFlags & 0x80) at += 3 * 2 ** ((screenFlags & 7) + 1)
  const out: Buffer[] = [bytes.subarray(0, at)]
  while (at < bytes.length) {
    const block = bytes[at]
    if (block === GIF_TRAILER) {
      out.push(bytes.subarray(at, at + 1))
      return Buffer.concat(out)
    }
    if (block === GIF_IMAGE) {
      if (at + 11 > bytes.length) fail('GIF image out of bounds')
      const imageFlags = bytes[at + 9]!
      let dataAt = at + 10
      if (imageFlags & 0x80) {
        dataAt += 3 * 2 ** ((imageFlags & 7) + 1)
      }
      // past the LZW minimum code size
      const end = gifSubBlocksEnd(bytes, dataAt + 1)
      out.push(bytes.subarray(at, end))
      at = end
      continue
    }
    if (block !== GIF_EXTENSION) fail('Unknown GIF block')
    const label = bytes[at + 1]
    const end = gifSubBlocksEnd(bytes, at + 2)
    const isApplicationKept =
      label === GIF_APPLICATION &&
      bytes[at + 2] === 11 &&
      KEPT_GIF_APPLICATIONS.has(
        bytes.toString('latin1', at + 3, at + 14)
      )
    if (
      label === GIF_GRAPHIC_CONTROL ||
      label === GIF_PLAIN_TEXT ||
      isApplicationKept
    ) {
      out.push(bytes.subarray(at, end))
    }
    at = end
  }
  fail('GIF has no trailer')
}

// chunks that decode, animate or colour it; not EXIF or XMP
const KEPT_WEBP_CHUNKS = new Set([
  'VP8 ',
  'VP8L',
  'VP8X',
  'ALPH',
  'ANIM',
  'ANMF',
  'ICCP'
])
const WEBP_XMP_FLAG = 0x04
const WEBP_EXIF_FLAG = 0x08

/** A WebP with only its image, animation and colour profile. */
export function stripWebpMetadata(bytes: Buffer): Buffer {
  if (
    bytes.toString('latin1', 0, 4) !== 'RIFF' ||
    bytes.toString('latin1', 8, 12) !== 'WEBP'
  ) {
    fail('Not a WebP')
  }
  const riffEnd = 8 + bytes.readUInt32LE(4)
  if (riffEnd > bytes.length) fail('WebP out of bounds')
  const out: Buffer[] = []
  let at = 12
  while (at + 8 <= riffEnd) {
    const type = bytes.toString('latin1', at, at + 4)
    const size = bytes.readUInt32LE(at + 4)
    // chunks are padded to an even length
    const end = at + 8 + size + (size % 2)
    if (end > riffEnd) fail('WebP chunk out of bounds')
    if (KEPT_WEBP_CHUNKS.has(type)) {
      let chunk = bytes.subarray(at, end)
      if (type === 'VP8X') {
        chunk = Buffer.from(chunk)
        chunk[8] = chunk[8]! & ~(WEBP_XMP_FLAG | WEBP_EXIF_FLAG)
      }
      out.push(chunk)
    }
    at = end
  }
  if (at !== riffEnd) fail('WebP ends mid-chunk')
  const head = Buffer.from(bytes.subarray(0, 12))
  head.writeUInt32LE(
    4 + out.reduce((sum, chunk) => sum + chunk.length, 0),
    4
  )
  return Buffer.concat([head, ...out])
}

export type StrippableFormat = 'jpeg' | 'png' | 'gif' | 'webp'

/** Keeps what changes how it shows; a malformed file throws. */
export function stripPrivateMetadata(
  bytes: Buffer,
  format: StrippableFormat
) {
  switch (format) {
    case 'jpeg':
      return stripJpegMetadata(bytes)
    case 'png':
      return stripPngMetadata(bytes)
    case 'gif':
      return stripGifMetadata(bytes)
    case 'webp':
      return stripWebpMetadata(bytes)
  }
}

/**
 * Puts the kept EXIF of `source` (a JPEG or PNG) into `target`, a
 * fresh JPEG encode, which sharp writes without it: right after its
 * SOI and JFIF segment. The rotation is in the encode's pixels, so
 * its Orientation tag is dropped.
 */
export function copyKeptExif(source: Buffer, target: Buffer) {
  const exif = findExif(source)
  if (!exif) return target
  const rebuilt = keptExif(exif, { isOrientationDropped: true })
  if (!rebuilt) return target
  const segment = jpegSegment(
    APP1,
    Buffer.concat([EXIF_HEADER, rebuilt])
  )
  let at = 2
  // after JFIF, which must come first
  if (target[at] === 0xff && target[at + 1] === APP0) {
    at += 2 + target.readUInt16BE(at + 2)
  }
  return Buffer.concat([
    target.subarray(0, at),
    segment,
    target.subarray(at)
  ])
}

/** The TIFF body of a JPEG's EXIF segment or a PNG's eXIf chunk. */
function findExif(bytes: Buffer): Buffer | undefined {
  if (startsWith(bytes, PNG_SIGNATURE)) {
    let at = PNG_SIGNATURE.length
    while (at + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(at)
      const type = bytes.toString('latin1', at + 4, at + 8)
      if (type === 'eXIf') {
        return bytes.subarray(at + 8, at + 8 + length)
      }
      if (type === 'IEND') return undefined
      at += 12 + length
    }
    return undefined
  }
  if (bytes[0] !== 0xff || bytes[1] !== SOI) return undefined
  let at = 2
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]!
    if (marker === SOS || marker === EOI) return undefined
    const end = at + 2 + bytes.readUInt16BE(at + 2)
    if (end > bytes.length) return undefined
    const data = bytes.subarray(at + 4, end)
    if (marker === APP1 && startsWith(data, EXIF_HEADER)) {
      return data.subarray(EXIF_HEADER.length)
    }
    at = end
  }
  return undefined
}
