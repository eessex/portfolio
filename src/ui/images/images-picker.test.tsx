import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'

import { mockFile } from '@/test/helpers'
import { uploadImageFile } from '@/ui/images/direct-upload'
import { ImagesPicker } from '@/ui/images/images-picker'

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

const uploadImageFileMock = jest.mocked(uploadImageFile)

URL.createObjectURL = jest.fn(() => 'blob:mock-preview')
URL.revokeObjectURL = jest.fn()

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

// settles the combobox's first search fetch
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

describe('ImagesPicker', () => {
  const originalImage = global.Image

  beforeEach(() => {
    global.Image = LoadingImage as unknown as typeof Image
    uploadImageFileMock.mockReset()
    uploadImageFileMock.mockResolvedValue('upload-id')
    fetchMock.resetMocks()
    fetchMock.mockImplementation(async () => {
      const body = { res: [], nextCursor: null, totalCount: 0 }
      return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' }
      })
    })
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
      pickFiles('a.jpg', 'b.jpg')
      await waitFor(() =>
        expect(openGroup().getByLabelText(/caption/i)).toBeVisible()
      )
      fireEvent.click(
        chip('b.jpg').getByRole('button', { name: /^edit$/i })
      )
      fireEvent.change(openGroup().getByLabelText(/alt text/i), {
        target: { value: 'On stage' }
      })
      // Save waits for the upload; the toggle doesn't
      fireEvent.click(
        screen.getByRole('button', { name: /search images/i })
      )
      expect(
        screen.queryByRole('group', { name: /new image/i })
      ).not.toBeInTheDocument()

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
