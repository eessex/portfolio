import {
  act,
  fireEvent,
  render,
  screen
} from '@testing-library/react'
import { Activity } from 'react'

import { imageFixture } from '@/lib/images/fixtures'
import { mockFile } from '@/test/helpers'
import { uploadImageFile } from '@/ui/images/direct-upload'
import { ImagesPicker } from '@/ui/images/images-picker'
import { useResultsList } from '@/ui/use-results-list'

jest.mock('@/ui/use-results-list')

// fails to load a revoked URL, as a browser does
const revoked = new Set<string>()
class RevocableImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  naturalWidth = 1600
  naturalHeight = 900
  set src(value: string) {
    queueMicrotask(() =>
      revoked.has(value) ? this.onerror?.() : this.onload?.()
    )
  }
}

let urlCount = 0
let uploadCount = 0

beforeEach(() => {
  revoked.clear()
  global.Image = RevocableImage as unknown as typeof Image
  URL.createObjectURL = jest.fn(() => `blob:preview-${++urlCount}`)
  URL.revokeObjectURL = jest.fn((url: string) => revoked.add(url))
  jest
    .mocked(uploadImageFile)
    .mockImplementation(async () => `upload-${++uploadCount}`)
  ;(useResultsList as jest.Mock).mockReturnValue({
    query: '',
    setQuery: jest.fn(),
    items: [],
    isLoading: false,
    nextCursor: null,
    loadMoreRef: jest.fn(),
    ensureFirstPage: jest.fn()
  })
})

function Picker({
  mode = 'visible'
}: {
  mode?: 'visible' | 'hidden'
}) {
  return (
    <Activity mode={mode}>
      <form>
        <ImagesPicker coverImage={imageFixture} images={[]} />
      </form>
    </Activity>
  )
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  })
}

function emptyFileInput() {
  return Array.from(
    document.querySelectorAll<HTMLInputElement>('input[type=file]')
  ).find((input) => !input.files?.length)!
}

function openSaveButton() {
  return screen
    .getAllByRole('button', { name: 'Save image' })
    .find((button) => !button.closest('fieldset[hidden]'))!
}

async function addImage(name: string) {
  fireEvent.change(emptyFileInput(), {
    target: { files: [mockFile(name)] }
  })
  await settle()
  fireEvent.click(openSaveButton())
  await settle()
}

/** The upload fields the form would submit, by entry index. */
function submittedUploads() {
  const form = document.querySelector('form')!
  return [...new FormData(form).entries()]
    .filter(([name]) => /^images\[\d+\]\.upload/.test(name))
    .map(([name, value]) => `${name}=${String(value)}`)
}

function chipTitles() {
  return screen
    .getAllByRole('button', { name: 'Edit' })
    .map((button) => button.closest('[class*=selected-result]'))
    .map((chip) => chip?.textContent?.replace('Edit', ''))
}

describe('ImagesPicker', () => {
  it('submits every added image, newest first', async () => {
    render(<Picker />)

    await addImage('a.jpg')
    await addImage('b.jpg')

    expect(submittedUploads()).toEqual([
      'images[2].uploadId=upload-1',
      'images[2].uploadFilename=a.jpg',
      'images[1].uploadId=upload-2',
      'images[1].uploadFilename=b.jpg'
    ])
  })

  it('still submits its uploads when hidden and shown again', async () => {
    const { rerender } = render(<Picker />)
    await addImage('a.jpg')
    await addImage('b.jpg')
    const before = submittedUploads()

    rerender(<Picker mode='hidden' />)
    rerender(<Picker />)
    await settle()

    expect(submittedUploads()).toEqual(before)
    expect(
      screen.queryByText(/couldn.t be loaded/i)
    ).not.toBeInTheDocument()
    // the chips' thumbnails get live URLs again
    for (const img of screen.getAllByRole('img')) {
      expect(revoked.has(img.getAttribute('src')!)).toBe(false)
    }
  })

  it("won't save an empty draft into a blank chip", async () => {
    render(<Picker />)

    fireEvent.click(openSaveButton())
    await settle()

    expect(chipTitles()).toEqual(['Test imageimage.jpg'])
    expect(emptyFileInput()).toHaveFocus()
  })

  it('keeps a draft open while its file uploads', async () => {
    jest
      .mocked(uploadImageFile)
      .mockImplementationOnce(() => new Promise(() => {}))
    render(<Picker />)
    fireEvent.change(emptyFileInput(), {
      target: { files: [mockFile('a.jpg')] }
    })
    await settle()

    fireEvent.click(
      screen.getByRole('button', { name: /search images/i })
    )
    await settle()

    expect(openSaveButton()).toBeDisabled()
    expect(chipTitles()).toEqual(['Test imageimage.jpg'])
    // points at what it's waiting on
    expect(screen.getByRole('progressbar')).toHaveFocus()
  })
})
