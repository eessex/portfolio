import { render, screen } from '@testing-library/react'

import { VARIANT_VERSION } from '@/lib/images/util'
import { StoredImage } from '@/ui/images/stored-image'

const url = 'https://bucket.example/images/abc.svg'

describe('StoredImage', () => {
  it('serves an SVG as uploaded, skipping the optimizer', () => {
    render(
      <StoredImage
        image={{ url, format: 'svg' }}
        alt='Logo'
        width={100}
        height={40}
      />
    )
    expect(screen.getByAltText('Logo')).toHaveAttribute('src', url)
  })

  it('sends a raster image without variants through the optimizer', () => {
    render(
      <StoredImage
        image={{
          url: 'https://bucket.example/images/abc.jpg',
          format: 'jpeg'
        }}
        alt='Photo'
        width={100}
        height={40}
      />
    )
    expect(screen.getByAltText('Photo').getAttribute('src')).toMatch(
      /^\/_next\/image\?url=/
    )
  })

  it('serves a narrow image only the variant widths it has', () => {
    render(
      <StoredImage
        image={{
          url: 'https://bucket.example/images/abc.jpg',
          format: 'jpeg',
          variantVersion: VARIANT_VERSION,
          width: 700
        }}
        alt='Photo'
        fill
        sizes='100vw'
      />
    )
    const img = screen.getByAltText('Photo')
    const urls = [
      img.getAttribute('src'),
      ...img
        .getAttribute('srcset')!
        .split(', ')
        .map((entry) => entry.split(' ')[0])
    ]
    expect(urls).toContain(
      `https://bucket.example/images/abc_v${VARIANT_VERSION}_800.webp`
    )
    for (const url of urls) {
      expect(url).toMatch(/_v\d+_(192|256|640|800)\.webp$/)
    }
  })

  it('sends a variant image with no width through the optimizer', () => {
    render(
      <StoredImage
        image={{
          url: 'https://bucket.example/images/abc.jpg',
          format: 'jpeg',
          variantVersion: VARIANT_VERSION
        }}
        alt='Photo'
        width={100}
        height={40}
      />
    )
    expect(screen.getByAltText('Photo').getAttribute('src')).toMatch(
      /^\/_next\/image\?url=/
    )
  })
})
