/**
 * Server-only, deliberately not a `'use server'` module: its exports
 * would otherwise be public server actions.
 */
import { generateText } from 'ai'

import {
  hasVariants,
  imageVariantUrl,
  isSvg,
  OG_IMAGE_WIDTH
} from '@/lib/images/util'
import { MAX_STRING_LENGTH_SHORT } from '@/lib/schemas/primitives'

const TIMEOUT_MS = 20_000

/**
 * Shared by on-save generation and the CSV backfill, so both read
 * alike.
 */
export const ALT_TEXT_PROMPT = `Write alt text for this image on a portfolio website.
Describe what is visible for someone using a screen reader: the subject, the setting and anything notable, in one plain sentence of at most 200 characters.
Don't start with "Image of", "Photo of" or similar.
For a poster, flyer or other graphic with text, start with a short phrase naming the show (its headliner or series, and its venue or city), then describe the artwork; don't copy out dates, times, prices or full lineups.
You may name anything the context below or text printed in the image names. Never identify a person from their face or appearance alone.
Reply with the alt text only.`

/**
 * The AI Gateway model (`provider/model`) that fills a blank alt on
 * upload. Unset turns generation off, so no instance pays for it
 * without opting in.
 */
export function altTextModel(): string | undefined {
  return process.env.ALT_TEXT_MODEL?.trim() || undefined
}

interface AltTextImage {
  url: string
  format?: string
  variantVersion?: number
}

/**
 * The 1200 variant when it exists, else the original. None for SVG,
 * which vision models don't take.
 */
export function altTextImageUrl(
  image: AltTextImage
): string | undefined {
  if (isSvg(image)) return undefined
  if (!hasVariants(image)) return image.url
  return imageVariantUrl(
    image.url,
    OG_IMAGE_WIDTH,
    image.variantVersion!
  )
}

export interface AltTextContext {
  title?: string
  caption?: string
  type?: string
  usedOn?: string[]
}

export function buildAltTextContext({
  title,
  caption,
  type,
  usedOn
}: AltTextContext): string {
  const lines = [
    title && `Title: ${title}`,
    caption && `Caption: ${caption}`,
    type && `Category: ${type}`,
    usedOn?.length && `Shown on: ${usedOn.join('; ')}`
  ].filter(Boolean)
  return lines.length
    ? `Context:\n${lines.join('\n')}`
    : 'Context: none'
}

/** Trimmed, unquoted, one line, and short enough for the column. */
export function cleanAltText(text: string): string | undefined {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  // only a wrapping pair, so `"Air Time" poster` keeps its quotes
  const line = /^["“].*["”]$/.test(collapsed)
    ? collapsed.slice(1, -1).trim()
    : collapsed
  if (!line) return undefined
  if (line.length <= MAX_STRING_LENGTH_SHORT) return line
  const cut = line.slice(0, MAX_STRING_LENGTH_SHORT - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/**
 * Describes an image through AI Gateway. Undefined when generation is
 * off or fails: alt text is never worth failing a save over.
 */
export async function generateAltText({
  imageUrl,
  context = {}
}: {
  imageUrl: string
  context?: AltTextContext
}): Promise<string | undefined> {
  const model = altTextModel()
  if (!model) return undefined
  try {
    const { text } = await generateText({
      model,
      maxOutputTokens: 300,
      timeout: TIMEOUT_MS,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'file',
              mediaType: 'image',
              data: new URL(imageUrl)
            },
            {
              type: 'text',
              text: `${ALT_TEXT_PROMPT}\n\n${buildAltTextContext(context)}`
            }
          ]
        }
      ]
    })
    return cleanAltText(text)
  } catch (err) {
    console.warn(
      'Alt text generation failed:',
      (err as Error).message
    )
    return undefined
  }
}
