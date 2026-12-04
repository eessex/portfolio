import { generateText } from 'ai'

import {
  altTextImageUrl,
  buildAltTextContext,
  cleanAltText,
  generateAltText
} from '@/lib/images/alt-text'
import { MAX_STRING_LENGTH_SHORT } from '@/lib/schemas/primitives'

const generateTextMock = generateText as jest.Mock

const IMAGE_URL = 'https://store.example/images/abc.jpg'

describe('altTextImageUrl', () => {
  it('uses the 1200 variant when variants exist', () => {
    expect(
      altTextImageUrl({
        url: IMAGE_URL,
        format: 'jpeg',
        variantVersion: 2
      })
    ).toBe('https://store.example/images/abc_v2_1200.webp')
  })

  it('falls back to the original without variants', () => {
    expect(altTextImageUrl({ url: IMAGE_URL, format: 'jpeg' })).toBe(
      IMAGE_URL
    )
  })

  it('skips SVG', () => {
    expect(
      altTextImageUrl({ url: 'https://x/a.svg', format: 'svg' })
    ).toBeUndefined()
  })
})

describe('buildAltTextContext', () => {
  it('lists only the fields given', () => {
    expect(
      buildAltTextContext({ title: 'Live', usedOn: ['A', 'B'] })
    ).toBe('Context:\nTitle: Live\nShown on: A; B')
  })

  it('says when there is none', () => {
    expect(buildAltTextContext({ usedOn: [] })).toBe('Context: none')
  })
})

describe('cleanAltText', () => {
  it('trims, unquotes and joins lines', () => {
    expect(cleanAltText(' "A dog\n on a beach." ')).toBe(
      'A dog on a beach.'
    )
  })

  it('keeps quotes that open a title', () => {
    expect(cleanAltText('"Air Time" poster')).toBe(
      '"Air Time" poster'
    )
  })

  it('returns undefined for empty text', () => {
    expect(cleanAltText('  ""  ')).toBeUndefined()
  })

  it('cuts long text at a word to fit the column', () => {
    const cleaned = cleanAltText('word '.repeat(100))!
    expect(cleaned.length).toBeLessThanOrEqual(
      MAX_STRING_LENGTH_SHORT
    )
    expect(cleaned).toMatch(/word…$/)
  })
})

describe('generateAltText', () => {
  const env = process.env

  beforeEach(() => {
    process.env = {
      ...env,
      ALT_TEXT_MODEL: 'anthropic/claude-haiku-5.5'
    }
    generateTextMock.mockReset()
  })

  afterAll(() => {
    process.env = env
  })

  it('is off without ALT_TEXT_MODEL', async () => {
    delete process.env.ALT_TEXT_MODEL
    expect(
      await generateAltText({ imageUrl: IMAGE_URL })
    ).toBeUndefined()
    expect(generateTextMock).not.toHaveBeenCalled()
  })

  it('sends the image and context to the model', async () => {
    generateTextMock.mockResolvedValueOnce({
      text: 'A crowd facing a lit stage.'
    })
    expect(
      await generateAltText({
        imageUrl: IMAGE_URL,
        context: { caption: 'Opening night' }
      })
    ).toBe('A crowd facing a lit stage.')

    const [{ model, messages }] = generateTextMock.mock.calls[0]
    expect(model).toBe('anthropic/claude-haiku-5.5')
    const [image, text] = messages[0].content
    expect(image.data).toEqual(new URL(IMAGE_URL))
    expect(text.text).toContain('Caption: Opening night')
    // a flyer's printed show name is fair to use; faces never are
    expect(text.text).toContain('text printed in the image')
    expect(text.text).toContain('Never identify a person')
  })

  it('returns undefined when the call fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation()
    generateTextMock.mockRejectedValueOnce(new Error('no credits'))
    expect(
      await generateAltText({ imageUrl: IMAGE_URL })
    ).toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
