import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import { Activity } from 'react'

import { imageFixture } from '@/lib/images/fixtures'
import { mockFile } from '@/test/helpers'
import { uploadImageFile } from '@/ui/images/direct-upload'
import { ImagesPicker } from '@/ui/images/images-picker'
import { useResultsList } from '@/ui/use-results-list'

jest.mock('@/ui/use-results-list')

// jsdom has no DataTransfer to build a FileList from
jest.mock('@/ui/form/input-files', () => ({
  setInputFiles: jest.fn((input: HTMLInputElement, files: File[]) => {
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: files
    })
    return true
  })
}))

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

const uploadImageFileMock = jest.mocked(uploadImageFile)

class LoadingImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  naturalWidth = 800
  naturalHeight = 600

  set src(_value: string) {
    queueMicrotask(() => this.onload?.())
  }
}

function hiddenValues(container: HTMLElement, field: string) {
  return Array.from(
    container.querySelectorAll<HTMLInputElement>(
      `input[type="hidden"][name$="].${field}"]`
    )
  ).map((input) => [input.name, input.value])
}

function isAfter(node: Node, other: Node) {
  return !!(
    other.compareDocumentPosition(node) &
    Node.DOCUMENT_POSITION_FOLLOWING
  )
}

// hidden entries' inputs share the label
function openFileInput() {
  return within(
    screen.getByRole('group', { name: /new image/i })
  ).getByLabelText(/upload new images/i)
}

async function renderPicker() {
  return await act(async () => render(<ImagesPicker />))
}

function pickFiles(...names: string[]) {
  const files = names.map((name) =>
    name.endsWith('.pdf')
      ? mockFile(name, 1024, 'application/pdf')
      : mockFile(name)
  )
  fireEvent.change(openFileInput(), {
    target: { files }
  })
}

describe('ImagesPicker picking several files', () => {
  const originalImage = global.Image

  beforeEach(() => {
    global.Image = LoadingImage as unknown as typeof Image
    URL.createObjectURL = jest.fn(() => 'blob:mock-preview')
    URL.revokeObjectURL = jest.fn()
    uploadImageFileMock.mockReset()
    uploadImageFileMock.mockResolvedValue('upload-id')
  })

  afterEach(() => {
    global.Image = originalImage
  })

  it('accepts several files at once', async () => {
    await renderPicker()

    expect(openFileInput()).toHaveAttribute('multiple')
  })

  it('adds a chip per extra file, keeping the first one open', async () => {
    const { container } = await renderPicker()

    pickFiles('a.jpg', 'b.jpg', 'c.jpg')

    expect(
      await screen.findByRole('button', { name: /replace image/i })
    ).toBeVisible()
    // details open once the image loads
    await waitFor(() =>
      expect(
        within(
          screen.getByRole('group', { name: /new image/i })
        ).getByLabelText(/caption/i)
      ).toBeVisible()
    )
    expect(screen.getByText('b.jpg')).toBeVisible()
    expect(screen.getByText('c.jpg')).toBeVisible()
    expect(
      screen.getAllByRole('button', { name: /^edit$/i })
    ).toHaveLength(2)

    expect(hiddenValues(container, 'uploadFilename')).toEqual([
      ['images[0].uploadFilename', 'a.jpg'],
      ['images[1].uploadFilename', 'b.jpg'],
      ['images[2].uploadFilename', 'c.jpg']
    ])
    await waitFor(() =>
      expect(hiddenValues(container, 'uploadId')).toEqual([
        ['images[0].uploadId', 'upload-id'],
        ['images[1].uploadId', 'upload-id'],
        ['images[2].uploadId', 'upload-id']
      ])
    )
  })

  it('shows a chip as busy until its upload finishes', async () => {
    const finishes: ((id: string) => void)[] = []
    uploadImageFileMock.mockImplementation(
      () => new Promise((resolve) => finishes.push(resolve))
    )
    await renderPicker()

    pickFiles('a.jpg', 'b.jpg')

    await screen.findByText('b.jpg')
    await waitFor(() => expect(finishes).toHaveLength(2))
    // only the chip's: the open entry shows its own progress
    expect(screen.getAllByText('Loading')).toHaveLength(1)

    finishes.forEach((finish) => finish('upload-id'))

    await waitFor(() =>
      expect(screen.queryByText('Loading')).not.toBeInTheDocument()
    )
    expect(screen.getByText('b.jpg')).toBeVisible()
  })

  it('lists every refused file of a pick together', async () => {
    await renderPicker()

    pickFiles('big.pdf', 'b.jpg', 'notes.pdf')

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        /"big.pdf" isn.t a supported image.*"notes.pdf" isn.t a supported image/
      )
    )
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByText('b.jpg')).toBeVisible()
    // the open entry is left to pick another file, the list under it
    const fileInput = openFileInput()
    expect(fileInput).toBeVisible()
    expect(isAfter(screen.getByRole('alert'), fileInput)).toBe(true)
    expect(fileInput).toHaveAccessibleDescription(
      expect.stringMatching(/big.pdf.*notes.pdf/)
    )
  })

  it('collapses every valid image when part of a pick is refused', async () => {
    const { container } = await renderPicker()

    pickFiles('a.jpg', 'notes.pdf', 'c.jpg')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      /"notes.pdf" isn.t a supported image/
    )
    // a blank input to pick again, the errors under it, chips below
    const fileInput = openFileInput()
    expect(fileInput).toBeVisible()
    expect(fileInput).toHaveAccessibleDescription(
      expect.stringMatching(/notes.pdf/)
    )
    expect(isAfter(alert, fileInput)).toBe(true)
    expect(isAfter(screen.getByText('a.jpg'), alert)).toBe(true)
    expect(screen.getByText('c.jpg')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /replace image/i })
    ).not.toBeInTheDocument()
    expect(hiddenValues(container, 'uploadFilename')).toEqual([
      ['images[1].uploadFilename', 'a.jpg'],
      ['images[2].uploadFilename', 'c.jpg']
    ])
    expect(fileInput).toHaveFocus()
  })

  it('leaves focus elsewhere in the form when the source collapses', async () => {
    await act(async () =>
      render(
        <>
          <input aria-label='Other field' />
          <ImagesPicker />
        </>
      )
    )
    const other = screen.getByLabelText('Other field')
    other.focus()

    pickFiles('a.jpg', 'notes.pdf')

    expect(await screen.findByText('a.jpg')).toBeVisible()
    expect(other).toHaveFocus()
  })

  it('moves focus to a blank image after saving a multi-file pick', async () => {
    await renderPicker()
    pickFiles('a.jpg', 'b.jpg')
    expect(await screen.findByText('b.jpg')).toBeVisible()
    const save = within(
      screen.getByRole('group', { name: /new image/i })
    ).getByRole('button', { name: /save image/i })
    await waitFor(() => expect(save).toBeEnabled())

    fireEvent.click(save)

    await waitFor(() => expect(openFileInput()).toHaveFocus())
    expect(openFileInput()).not.toHaveValue()
    expect(screen.getByText('a.jpg')).toBeVisible()
    expect(screen.getByText('b.jpg')).toBeVisible()
  })

  describe('once the open image can be collapsed', () => {
    // resolves b.jpg's pixel check as too small
    let refuseB: () => void

    beforeEach(() => {
      // jsdom's own validity can't see the mocked `files`
      jest
        .spyOn(HTMLInputElement.prototype, 'checkValidity')
        .mockImplementation(function (this: HTMLInputElement) {
          return this.type !== 'file' || !!this.files?.length
        })
      jest
        .mocked(URL.createObjectURL)
        .mockImplementation((file) => `blob:${(file as File).name}`)
    })

    afterEach(() => {
      jest
        .mocked(HTMLInputElement.prototype.checkValidity)
        .mockRestore()
      jest
        .mocked(URL.createObjectURL)
        .mockImplementation(() => 'blob:mock-preview')
    })

    function holdB() {
      global.Image = class extends LoadingImage {
        set src(value: string) {
          if (value === 'blob:b.jpg') {
            refuseB = () => {
              this.naturalWidth = 1
              this.onload?.()
            }
          } else queueMicrotask(() => this.onload?.())
        }
      } as unknown as typeof Image
    }

    function openGroup() {
      return within(screen.getByRole('group', { name: /new image/i }))
    }

    function chip(name: string) {
      const row = screen
        .getByText(name)
        .closest<HTMLElement>('.selected-result')
      if (!row) throw new Error(`No chip for ${name}`)
      return within(row)
    }

    it('collapses the source when a slow check refuses an extra', async () => {
      holdB()
      await renderPicker()
      pickFiles('a.jpg', 'b.jpg')
      await waitFor(() =>
        expect(openGroup().getByLabelText(/caption/i)).toBeVisible()
      )

      act(() => refuseB())

      expect(screen.getByText('a.jpg')).toBeVisible()
      expect(openFileInput()).toBeVisible()
      expect(openFileInput()).toHaveAccessibleDescription(
        expect.stringMatching(/b.jpg/)
      )
    })

    it('leaves the source open once typed in', async () => {
      holdB()
      await renderPicker()
      pickFiles('a.jpg', 'b.jpg')
      const caption = await waitFor(() => {
        const input = openGroup().getByLabelText(/caption/i)
        expect(input).toBeVisible()
        return input
      })
      fireEvent.change(caption, { target: { value: 'Live' } })

      act(() => refuseB())

      expect(caption).toBeVisible()
      expect(screen.getByRole('alert')).toHaveTextContent(/b.jpg/)
    })

    it('leaves the source open once saved and reopened', async () => {
      holdB()
      await renderPicker()
      pickFiles('a.jpg', 'b.jpg')
      const save = openGroup().getByRole('button', {
        name: /save image/i
      })
      await waitFor(() => expect(save).toBeEnabled())
      fireEvent.click(save)
      fireEvent.click(
        chip('a.jpg').getByRole('button', { name: /^edit$/i })
      )

      act(() => refuseB())

      expect(
        openGroup().getByRole('button', { name: /replace image/i })
      ).toBeVisible()
      expect(openGroup().getByLabelText(/caption/i)).toBeVisible()
    })

    it('clears refused files once another editor opens', async () => {
      await renderPicker()
      pickFiles('a.jpg', 'notes.pdf')
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /notes.pdf/
      )

      fireEvent.click(
        chip('a.jpg').getByRole('button', { name: /^edit$/i })
      )

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('keeps typed details when a chip’s upload fails', async () => {
      const errorSpy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      let failB: (err: Error) => void = () => {}
      uploadImageFileMock.mockImplementation((file) =>
        file.name === 'b.jpg'
          ? new Promise((_resolve, reject) => {
              failB = reject
            })
          : Promise.resolve('upload-id')
      )
      await renderPicker()
      pickFiles('a.jpg')
      await waitFor(() =>
        expect(openGroup().getByLabelText(/caption/i)).toBeVisible()
      )
      fireEvent.change(openGroup().getByLabelText(/alt text/i), {
        target: { value: 'On stage' }
      })
      // the refused file collapses the source while b.jpg uploads
      fireEvent.change(
        document.querySelector('input[name="images[0].file"]')!,
        {
          target: {
            files: [
              mockFile('b.jpg'),
              mockFile('notes.pdf', 1024, 'application/pdf')
            ]
          }
        }
      )
      await waitFor(() =>
        expect(chip('b.jpg').getByText('Loading')).toBeInTheDocument()
      )
      await waitFor(() =>
        expect(uploadImageFileMock).toHaveBeenCalledTimes(2)
      )

      await act(async () => failB(new Error('offline')))

      expect(screen.getByRole('alert')).toHaveTextContent(
        /"b.jpg" couldn.t be uploaded.*keep the details/
      )
      const fields = document.querySelector<HTMLInputElement>(
        'input[name="images[1].alt"]'
      )
      expect(fields).toHaveValue('On stage')
      expect(fields).not.toBeVisible()

      // a submit finds its missing file: it opens rather than block unseen
      const fileInput = document.querySelector<HTMLInputElement>(
        'input[name="images[1].file"]'
      )!
      // the mock's `files` outlive clearing the input
      Object.defineProperty(fileInput, 'files', { value: [] })
      fireEvent(fileInput, new Event('invalid', { cancelable: true }))

      expect(fields).toBeVisible()
      expect(fileInput).toHaveFocus()
      errorSpy.mockRestore()
    })
  })

  it('clears the list on the next pick', async () => {
    const { container } = await renderPicker()

    pickFiles('notes.pdf')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /notes.pdf/
    )

    pickFiles('a.jpg')

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(container.querySelector('[data-uploading]')).toBeNull()
    )
  })

  it('drops a chip whose upload fails, with its error', async () => {
    const errorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    uploadImageFileMock.mockImplementation(async (file) => {
      if (file.name === 'b.jpg') throw new Error('offline')
      return 'upload-id'
    })
    await renderPicker()

    pickFiles('a.jpg', 'b.jpg')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/"b.jpg" couldn.t be uploaded/)
    expect(screen.queryByText('b.jpg')).not.toBeInTheDocument()
    // a late failure leaves the open image as it is, the list under it
    const preview = within(
      screen.getByRole('group', { name: /new image/i })
    ).getByRole('button', { name: /replace image/i })
    expect(preview).toBeVisible()
    expect(isAfter(alert, preview)).toBe(true)
    errorSpy.mockRestore()
  })
})
