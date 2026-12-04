import {
  DEVICE_SIZES,
  formatMegabytes,
  hasStaleVariants,
  hasVariants,
  IMAGE_SIZES,
  imageAspect,
  imageVariantUrl,
  ogImage,
  rasterUploadFormat,
  VARIANT_VERSION,
  VARIANT_WIDTHS,
  writtenVariantWidths
} from '@/lib/images/util'

describe('formatMegabytes', () => {
  it('rounds to one decimal place', () => {
    expect(formatMegabytes(4 * 1000 * 1000)).toBe('4 MB')
    expect(formatMegabytes(4.5 * 1000 * 1000)).toBe('4.5 MB')
    expect(formatMegabytes(7_340_000)).toBe('7.3 MB')
  })
})

const original = 'https://store.example/images/abc.jpg'

describe('imageAspect', () => {
  it('prefers the stored size once variants are written', () => {
    expect(
      imageAspect({
        width: 800,
        height: 400,
        aspect: 1,
        variantVersion: 1
      })
    ).toBe(2)
  })

  it('keeps a legacy aspect over a possibly pre-rotation size', () => {
    expect(
      imageAspect({ width: 800, height: 600, aspect: 0.75 })
    ).toBe(0.75)
  })

  it('uses the size when there is no aspect', () => {
    expect(imageAspect({ width: 800, height: 400 })).toBe(2)
  })

  it('falls back to aspect, then a square', () => {
    expect(imageAspect({ aspect: 1.5 })).toBe(1.5)
    expect(imageAspect({})).toBe(1)
  })
})

describe('hasVariants', () => {
  it('needs a format and a variant version', () => {
    expect(
      hasVariants({
        url: original,
        format: 'jpeg',
        variantVersion: 1
      })
    ).toBe(true)
    expect(
      hasVariants({
        url: original,
        format: 'jpeg',
        variantVersion: 0
      })
    ).toBe(false)
    expect(hasVariants({ url: original, variantVersion: 1 })).toBe(
      false
    )
  })

  it('needs the original width from v3', () => {
    const v3 = { url: original, format: 'jpeg', variantVersion: 3 }
    expect(hasVariants(v3)).toBe(false)
    expect(hasVariants({ ...v3, width: 1000 })).toBe(true)
    expect(hasVariants({ ...v3, variantVersion: 2 })).toBe(true)
  })

  it("leaves a newer version's widths to the optimizer", () => {
    expect(
      hasVariants({
        url: original,
        format: 'jpeg',
        variantVersion: VARIANT_VERSION + 1
      })
    ).toBe(false)
  })
})

describe('VARIANT_WIDTHS', () => {
  // a size change needs a new variant version
  it("matches next/image's sizes", () => {
    expect(VARIANT_WIDTHS).toEqual([...IMAGE_SIZES, ...DEVICE_SIZES])
  })
})

describe('writtenVariantWidths', () => {
  it('stops at the first width at or past the original from v3', () => {
    expect(writtenVariantWidths(3, 700)).toEqual([192, 256, 640, 800])
    expect(writtenVariantWidths(3, 800)).toEqual([192, 256, 640, 800])
    expect(writtenVariantWidths(3, 4032)).toEqual([
      192, 256, 640, 800, 1200, 1600
    ])
  })

  it('writes every width before v3', () => {
    expect(writtenVariantWidths(2, 700)).toEqual([
      192, 256, 640, 800, 1200, 1600
    ])
  })
})

describe('hasStaleVariants', () => {
  it('is only for raster rows with an older variant version', () => {
    expect(
      hasStaleVariants({ format: 'jpeg', variantVersion: 1 })
    ).toBe(true)
    expect(
      hasStaleVariants({
        format: 'jpeg',
        variantVersion: VARIANT_VERSION
      })
    ).toBe(false)
    // never written: left to the backfill
    expect(hasStaleVariants({ format: 'jpeg' })).toBe(false)
    expect(hasStaleVariants({ variantVersion: 1 })).toBe(false)
    expect(
      hasStaleVariants({ format: 'svg', variantVersion: 1 })
    ).toBe(false)
  })
})

describe('imageVariantUrl', () => {
  it('maps a width to the next variant up', () => {
    expect(imageVariantUrl(original, 640, 1)).toBe(
      'https://store.example/images/abc_v1_640.webp'
    )
    expect(imageVariantUrl(original, 700, 1)).toBe(
      'https://store.example/images/abc_v1_800.webp'
    )
    expect(imageVariantUrl(original, 100, 1)).toBe(
      'https://store.example/images/abc_v1_256.webp'
    )
  })

  it('caps at the largest variant', () => {
    expect(imageVariantUrl(original, 3840, 1)).toBe(
      'https://store.example/images/abc_v1_1600.webp'
    )
  })

  it("rounds up to the row's own version's widths", () => {
    expect(imageVariantUrl(original, 192, 2)).toBe(
      'https://store.example/images/abc_v2_192.webp'
    )
    expect(imageVariantUrl(original, 100, 2)).toBe(
      'https://store.example/images/abc_v2_192.webp'
    )
    // v1 has no 192
    expect(imageVariantUrl(original, 192, 1)).toBe(
      'https://store.example/images/abc_v1_256.webp'
    )
  })

  it("caps at a v3 row's last written width", () => {
    expect(imageVariantUrl(original, 1600, 3, 700)).toBe(
      'https://store.example/images/abc_v3_800.webp'
    )
    expect(imageVariantUrl(original, 640, 3, 700)).toBe(
      'https://store.example/images/abc_v3_640.webp'
    )
    // older rows wrote every width
    expect(imageVariantUrl(original, 1600, 2, 700)).toBe(
      'https://store.example/images/abc_v2_1600.webp'
    )
  })

  it('names each version so caches miss', () => {
    expect(imageVariantUrl(original, 640, 2)).toBe(
      'https://store.example/images/abc_v2_640.webp'
    )
  })
})

describe('ogImage', () => {
  it('uses the 1200 variant at its true size', () => {
    expect(
      ogImage({
        url: original,
        format: 'jpeg',
        variantVersion: 1,
        width: 1000,
        height: 500
      })
    ).toEqual({
      url: 'https://store.example/images/abc_v1_1200.webp',
      width: 1000,
      height: 500,
      type: 'image/webp'
    })
  })

  it("uses a narrow v3 original's last written width", () => {
    expect(
      ogImage({
        url: original,
        format: 'jpeg',
        variantVersion: 3,
        width: 700,
        height: 700
      })
    ).toEqual({
      url: 'https://store.example/images/abc_v3_800.webp',
      width: 700,
      height: 700,
      type: 'image/webp'
    })
  })

  it('uses the original without variants', () => {
    expect(
      ogImage({ url: original, width: 2400, height: 1200 })
    ).toEqual({ url: original, width: 1200, height: 600 })
  })

  it('has none for an SVG', () => {
    expect(
      ogImage({
        url: original,
        format: 'svg',
        width: 100,
        height: 40
      })
    ).toBeUndefined()
  })
})

describe('rasterUploadFormat', () => {
  it('maps raster formats but not SVG, which needs sanitizing', () => {
    expect(rasterUploadFormat('png')).toEqual({
      ext: 'png',
      contentType: 'image/png'
    })
    expect(rasterUploadFormat('svg')).toBeUndefined()
    expect(rasterUploadFormat('tiff')).toBeUndefined()
    expect(rasterUploadFormat(undefined)).toBeUndefined()
  })
})
