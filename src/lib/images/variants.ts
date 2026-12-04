/**
 * Server-only, deliberately not a `'use server'` module: its exports
 * would otherwise be public server actions.
 */
import sharp from 'sharp'

import {
  MAX_ANIMATION_PIXELS,
  VARIANT_QUALITY,
  VARIANT_VERSION,
  writtenVariantWidths
} from '@/lib/images/util'
import { storageAdapter } from '@/lib/storage'
import { imageVariantKey } from '@/lib/storage/keys'

const BLUR_WIDTH = 16

export interface ImageVariants {
  blurDataUrl: string
  variantVersion: number
  // the original's as displayed: EXIF-rotated, one frame
  width: number
  height: number
}

/** Writes the `writtenVariantWidths` WebPs and a blur placeholder. */
export async function generateImageVariants(
  id: string,
  bytes: Buffer
): Promise<ImageVariants> {
  const {
    pages = 1,
    pageHeight,
    autoOrient
  } = await sharp(bytes).metadata()
  const isAnimated = pages > 1
  const storage = storageAdapter()

  // first frame only, under sharp's default pixel limit, which so
  // holds each frame of an animation to it
  const blur = await sharp(bytes)
    .autoOrient()
    .resize({ width: BLUR_WIDTH })
    .webp({ quality: 40 })
    .toBuffer()

  // one at a time, so a large photo is decoded once per width, not
  // all at once
  for (const width of writtenVariantWidths(
    VARIANT_VERSION,
    autoOrient.width
  )) {
    const variant = await sharp(bytes, {
      animated: isAnimated,
      // the limit counts every frame, so sharp's default is too low
      limitInputPixels: isAnimated ? MAX_ANIMATION_PIXELS : undefined
    })
      .autoOrient()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: VARIANT_QUALITY, smartSubsample: true })
      .toBuffer()
    await storage.put(
      imageVariantKey(id, width, VARIANT_VERSION),
      variant,
      'image/webp',
      { isOverwriteAllowed: true }
    )
  }

  return {
    blurDataUrl: `data:image/webp;base64,${blur.toString('base64')}`,
    variantVersion: VARIANT_VERSION,
    width: autoOrient.width,
    height: pageHeight ?? autoOrient.height
  }
}
