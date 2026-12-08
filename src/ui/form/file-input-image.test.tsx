import {
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react'
import { Activity } from 'react'

import { MAX_UPLOAD_FILE_SIZE } from '@/lib/images/util'
import { getAbortControllers } from '@/test/__mocks__/browser/abortController'
import { mockFile } from '@/test/helpers'
import { FileInputImage } from '@/ui/form/file-input-image'
import { setInputFiles } from '@/ui/form/input-files'
import {
  ImageUploadError,
  uploadImageFile
} from '@/ui/images/direct-upload'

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

class FailingImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  naturalWidth = 0
  naturalHeight = 0

  set src(_value: string) {
    // Simulate a file the browser can't decode (real browsers fire
    // this asynchronously, so a microtask is enough to match that).
    queueMicrotask(() => this.onerror?.())
  }
}

class LoadingImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  naturalWidth = 800
  naturalHeight = 600

  set src(_value: string) {
    queueMicrotask(() => this.onload?.())
  }
}

class SmallImage extends LoadingImage {
  naturalWidth = 1200
  naturalHeight = 599
}

class HugeImage extends LoadingImage {
  naturalWidth = 8000
  naturalHeight = 5001
}

describe('FileInputImage', () => {
  const originalImage = global.Image

  afterEach(() => {
    global.Image = originalImage
  })

  it('falls back to the file input with an error when the image fails to load', async () => {
    global.Image = FailingImage as unknown as typeof Image
    const onChange = jest.fn()

    render(
      <FileInputImage label='Upload new image' onChange={onChange} />
    )

    fireEvent.change(screen.getByLabelText(/upload new image/i), {
      target: { files: [mockFile('corrupt.jpg')] }
    })

    await waitFor(() => {
      expect(
        screen.getByText(/couldn.t be loaded as an image/i)
      ).toBeInTheDocument()
    })

    const fileInput = screen.getByLabelText(/upload new image/i)
    expect(fileInput).not.toHaveAttribute('hidden')
    expect(fileInput).toBeRequired()
    expect(
      screen.queryByTitle('Uploaded image preview')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /remove image/i })
    ).not.toBeInTheDocument()
    expect(onChange).toHaveBeenCalledWith('', undefined, true)
  })

  it('rejects a file over the size limit without previewing it', async () => {
    ;(URL.createObjectURL as jest.Mock).mockClear()
    const onChange = jest.fn()

    render(
      <FileInputImage label='Upload new image' onChange={onChange} />
    )
    const fileInput = screen.getByLabelText(/upload new image/i)

    fireEvent.change(fileInput, {
      target: {
        files: [mockFile('huge.jpg', MAX_UPLOAD_FILE_SIZE + 1)]
      }
    })

    expect(screen.getByText(/too large/i)).toBeInTheDocument()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(fileInput).not.toHaveAttribute('hidden')
    expect(fileInput).toBeRequired()
    expect(onChange).toHaveBeenCalledWith('', undefined, true)
  })

  it('rejects an image over the pixel limit', async () => {
    global.Image = HugeImage as unknown as typeof Image
    const onChange = jest.fn()

    render(
      <FileInputImage label='Upload new image' onChange={onChange} />
    )

    fireEvent.change(screen.getByLabelText(/upload new image/i), {
      target: { files: [mockFile('huge.jpg')] }
    })

    await waitFor(() => {
      expect(screen.getByText(/too large/i)).toBeInTheDocument()
    })
    expect(onChange).toHaveBeenCalledWith('', undefined, true)
  })

  it('rejects an image under the minimum short edge', async () => {
    global.Image = SmallImage as unknown as typeof Image
    const onChange = jest.fn()

    render(
      <FileInputImage label='Upload new image' onChange={onChange} />
    )

    fireEvent.change(screen.getByLabelText(/upload new image/i), {
      target: { files: [mockFile('thumb.jpg')] }
    })

    await waitFor(() => {
      expect(screen.getByText(/too small/i)).toBeInTheDocument()
    })
    expect(
      screen.getByLabelText(/upload new image/i)
    ).not.toHaveAttribute('hidden')
    expect(onChange).toHaveBeenCalledWith('', undefined, true)
    expect(onChange).not.toHaveBeenCalledWith(
      'thumb.jpg',
      expect.anything(),
      true
    )
  })

  it('accepts a small SVG, since vectors have no minimum size', async () => {
    global.Image = SmallImage as unknown as typeof Image
    const onChange = jest.fn()

    render(
      <FileInputImage
        label='Upload new image'
        onChange={onChange}
        isSvgAllowed
      />
    )

    fireEvent.change(screen.getByLabelText(/upload new image/i), {
      target: { files: [mockFile('logo.svg', 1024, 'image/svg+xml')] }
    })

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(
        'logo.svg',
        1200 / 599,
        true
      )
    })
    expect(screen.queryByText(/too small/i)).not.toBeInTheDocument()
  })

  it('previews an SVG with no intrinsic size as square', async () => {
    global.Image = class extends LoadingImage {
      naturalWidth = 0
      naturalHeight = 0
    } as unknown as typeof Image
    const onChange = jest.fn()

    render(
      <FileInputImage
        label='Upload new image'
        onChange={onChange}
        isSvgAllowed
      />
    )

    fireEvent.change(screen.getByLabelText(/upload new image/i), {
      target: { files: [mockFile('logo.svg', 1024, 'image/svg+xml')] }
    })

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith('logo.svg', 1, true)
    })
  })

  it('limits the picker to supported raster types by default', () => {
    render(<FileInputImage label='Upload new image' />)

    expect(
      screen.getByLabelText(/upload new image/i)
    ).toHaveAttribute(
      'accept',
      'image/jpeg,image/png,image/webp,image/gif'
    )
  })

  it('adds SVG to the picker when allowed', () => {
    render(<FileInputImage label='Upload new image' isSvgAllowed />)

    expect(
      screen.getByLabelText(/upload new image/i)
    ).toHaveAttribute(
      'accept',
      'image/jpeg,image/png,image/webp,image/gif,image/svg+xml'
    )
  })

  it('rejects an SVG unless allowed', () => {
    const onChange = jest.fn()

    render(
      <FileInputImage label='Upload new image' onChange={onChange} />
    )

    fireEvent.change(screen.getByLabelText(/upload new image/i), {
      target: { files: [mockFile('logo.svg', 1024, 'image/svg+xml')] }
    })

    expect(
      screen.getByText(
        '"logo.svg" isn\'t a supported image. Choose a JPEG, PNG, WebP or GIF.'
      )
    ).toBeInTheDocument()
    expect(onChange).toHaveBeenCalledWith('', undefined, true)
  })

  it('rejects an unsupported file type before previewing it', () => {
    ;(URL.createObjectURL as jest.Mock).mockClear()
    const onChange = jest.fn()

    render(
      <FileInputImage label='Upload new image' onChange={onChange} />
    )
    const fileInput = screen.getByLabelText(/upload new image/i)

    fireEvent.change(fileInput, {
      target: {
        files: [mockFile('photo.heic', 1024, 'image/heic')]
      }
    })

    expect(
      screen.getByText(/isn't a supported image/i)
    ).toBeInTheDocument()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(fileInput).not.toHaveAttribute('hidden')
    expect(onChange).toHaveBeenCalledWith('', undefined, true)
  })

  it('clears a previous load error once a new file is chosen', async () => {
    global.Image = FailingImage as unknown as typeof Image

    render(<FileInputImage label='Upload new image' />)
    const fileInput = screen.getByLabelText(/upload new image/i)

    fireEvent.change(fileInput, {
      target: { files: [mockFile('corrupt.jpg')] }
    })
    await waitFor(() => {
      expect(
        screen.getByText(/couldn.t be loaded as an image/i)
      ).toBeInTheDocument()
    })

    fireEvent.change(fileInput, { target: { files: [] } })

    expect(
      screen.queryByText(/couldn.t be loaded as an image/i)
    ).not.toBeInTheDocument()
  })

  it('clears the file input filename when the preview is removed', async () => {
    global.Image = LoadingImage as unknown as typeof Image

    render(<FileInputImage label='Upload new image' />)
    const fileInput = screen.getByLabelText(/upload new image/i)
    const setValue = jest.fn()
    Object.defineProperty(fileInput, 'value', {
      configurable: true,
      get: () => '',
      set: setValue
    })

    fireEvent.change(fileInput, {
      target: { files: [mockFile('evepuffers.jpg')] }
    })

    const removeButton = await screen.findByRole('button', {
      name: /remove image/i
    })
    fireEvent.click(removeButton)

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: /remove image/i })
      ).not.toBeInTheDocument()
    })

    expect(setValue).toHaveBeenCalledWith('')
    expect(fileInput).not.toHaveAttribute('hidden')
    expect(fileInput).toBeRequired()
  })

  it('reopens the file picker when the preview is clicked', async () => {
    global.Image = LoadingImage as unknown as typeof Image

    render(<FileInputImage label='Upload new image' />)
    const fileInput = screen.getByLabelText(
      /upload new image/i
    ) as HTMLInputElement

    fireEvent.change(fileInput, {
      target: { files: [mockFile('cat.jpg')] }
    })

    const replaceButton = await screen.findByRole('button', {
      name: /replace image/i
    })
    const clickSpy = jest
      .spyOn(fileInput, 'click')
      .mockImplementation(() => {})
    fireEvent.click(replaceButton)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    clickSpy.mockRestore()
  })

  describe('direct upload', () => {
    beforeEach(() => {
      global.Image = LoadingImage as unknown as typeof Image
      uploadImageFileMock.mockClear()
    })

    function hiddenValue(container: HTMLElement, name: string) {
      return container.querySelector<HTMLInputElement>(
        `input[type="hidden"][name="${name}"]`
      )?.value
    }

    it('uploads a checked file once and submits its id, not the file', async () => {
      uploadImageFileMock.mockResolvedValueOnce('staged-id')
      const { container } = render(
        <FileInputImage label='Upload new image' isSvgAllowed />
      )

      fireEvent.change(screen.getByLabelText(/upload new image/i), {
        target: { files: [mockFile('cat.jpg')] }
      })

      await waitFor(() =>
        expect(hiddenValue(container, 'uploadId')).toBe('staged-id')
      )
      expect(hiddenValue(container, 'uploadFilename')).toBe('cat.jpg')
      expect(uploadImageFileMock).toHaveBeenCalledTimes(1)
      expect(uploadImageFileMock).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'cat.jpg' }),
        expect.objectContaining({ isSvgAllowed: true })
      )
    })

    it('reports busy and shows progress until the upload finishes', async () => {
      let finish: (id: string) => void = () => {}
      uploadImageFileMock.mockImplementationOnce(
        (_file, options) =>
          new Promise((resolve) => {
            options?.onProgress?.(40)
            finish = resolve
          })
      )
      const onBusyChange = jest.fn()
      const { container } = render(
        <FileInputImage
          label='Upload new image'
          onBusyChange={onBusyChange}
        />
      )

      fireEvent.change(screen.getByLabelText(/upload new image/i), {
        target: { files: [mockFile('cat.jpg')] }
      })

      const progress = await screen.findByRole('progressbar', {
        name: /uploading cat.jpg/i
      })
      await waitFor(() =>
        expect(progress).toHaveAttribute('value', '40')
      )
      expect(onBusyChange).toHaveBeenLastCalledWith(true)
      expect(
        container.querySelector('[data-uploading]')
      ).not.toBeNull()
      expect(hiddenValue(container, 'uploadId')).toBe('')

      finish('staged-id')

      await waitFor(() =>
        expect(onBusyChange).toHaveBeenLastCalledWith(false)
      )
      expect(
        screen.queryByRole('progressbar')
      ).not.toBeInTheDocument()
      expect(container.querySelector('[data-uploading]')).toBeNull()
    })

    it('reports busy from selection, before the preview has loaded', () => {
      // never loads, so the upload never starts
      global.Image = class {
        onload = null
        onerror = null
        src = ''
      } as unknown as typeof Image
      const onBusyChange = jest.fn()
      const { container } = render(
        <FileInputImage
          label='Upload new image'
          onBusyChange={onBusyChange}
        />
      )

      fireEvent.change(screen.getByLabelText(/upload new image/i), {
        target: { files: [mockFile('cat.jpg')] }
      })

      expect(onBusyChange).toHaveBeenLastCalledWith(true)
      expect(
        container.querySelector('[data-uploading]')
      ).not.toBeNull()
      expect(uploadImageFileMock).not.toHaveBeenCalled()
    })

    it('drops the file with an error when the upload fails', async () => {
      uploadImageFileMock.mockRejectedValueOnce(new Error('offline'))
      const errorSpy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      const onChange = jest.fn()
      const { container } = render(
        <FileInputImage
          label='Upload new image'
          onChange={onChange}
        />
      )

      fireEvent.change(screen.getByLabelText(/upload new image/i), {
        target: { files: [mockFile('cat.jpg')] }
      })

      await screen.findByText(/couldn.t be uploaded/i)
      expect(hiddenValue(container, 'uploadId')).toBeUndefined()
      expect(onChange).toHaveBeenLastCalledWith('', undefined, true)
      errorSpy.mockRestore()
    })

    it('shows an upload refusal as-is, not as a connection problem', async () => {
      uploadImageFileMock.mockRejectedValueOnce(
        new ImageUploadError(
          '"cat.jpg" couldn\'t be uploaded: You must be signed in.'
        )
      )
      const errorSpy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      render(<FileInputImage label='Upload new image' />)

      fireEvent.change(screen.getByLabelText(/upload new image/i), {
        target: { files: [mockFile('cat.jpg')] }
      })

      await screen.findByText(/you must be signed in/i)
      expect(
        screen.queryByText(/check your connection/i)
      ).not.toBeInTheDocument()
      errorSpy.mockRestore()
    })

    describe('hidden and shown again (a route Next keeps)', () => {
      const revoked = new Set<string>()
      let urlCount = 0

      // fails to load a revoked URL, as a browser does
      class RevocableImage extends LoadingImage {
        override set src(value: string) {
          queueMicrotask(() =>
            revoked.has(value) ? this.onerror?.() : this.onload?.()
          )
        }
      }

      beforeEach(() => {
        revoked.clear()
        global.Image = RevocableImage as unknown as typeof Image
        jest
          .mocked(URL.createObjectURL)
          .mockImplementation(() => `blob:preview-${++urlCount}`)
        jest
          .mocked(URL.revokeObjectURL)
          .mockImplementation((url) => revoked.add(url))
      })

      afterEach(() => {
        jest
          .mocked(URL.createObjectURL)
          .mockImplementation(() => 'blob:mock-preview')
        jest.mocked(URL.revokeObjectURL).mockImplementation(() => {})
      })

      function renderIn(mode: 'visible' | 'hidden') {
        return (
          <Activity mode={mode}>
            <FileInputImage label='Upload new image' />
          </Activity>
        )
      }

      it('keeps an uploaded file, its id and a live preview', async () => {
        uploadImageFileMock.mockResolvedValueOnce('staged-id')
        const { container, rerender } = render(renderIn('visible'))
        fireEvent.change(screen.getByLabelText(/upload new image/i), {
          target: { files: [mockFile('cat.jpg')] }
        })
        await waitFor(() =>
          expect(hiddenValue(container, 'uploadId')).toBe('staged-id')
        )

        rerender(renderIn('hidden'))
        rerender(renderIn('visible'))

        const preview = await screen.findByAltText(
          'Uploaded image preview'
        )
        await waitFor(() =>
          expect(revoked.has(preview.getAttribute('src')!)).toBe(
            false
          )
        )
        expect(hiddenValue(container, 'uploadId')).toBe('staged-id')
        expect(hiddenValue(container, 'uploadFilename')).toBe(
          'cat.jpg'
        )
        expect(
          screen.queryByText(/couldn.t be loaded/i)
        ).not.toBeInTheDocument()
        expect(uploadImageFileMock).toHaveBeenCalledTimes(1)
      })

      it('restarts an upload that hiding cut off', async () => {
        uploadImageFileMock
          .mockImplementationOnce(() => new Promise(() => {}))
          .mockResolvedValueOnce('second-id')
        const { container, rerender } = render(renderIn('visible'))
        fireEvent.change(screen.getByLabelText(/upload new image/i), {
          target: { files: [mockFile('cat.jpg')] }
        })
        await waitFor(() =>
          expect(uploadImageFileMock).toHaveBeenCalledTimes(1)
        )
        const [, firstOptions] = uploadImageFileMock.mock.calls[0]!
        const first = getAbortControllers().find(
          (controller) => controller.signal === firstOptions?.signal
        )

        rerender(renderIn('hidden'))
        expect(first?.abort).toHaveBeenCalled()
        rerender(renderIn('visible'))

        await waitFor(() =>
          expect(hiddenValue(container, 'uploadId')).toBe('second-id')
        )
        expect(uploadImageFileMock).toHaveBeenCalledTimes(2)
      })

      it('restarts the progress bar from 0', async () => {
        uploadImageFileMock
          .mockImplementationOnce((_file, options) => {
            options?.onProgress?.(80)
            return new Promise(() => {})
          })
          .mockImplementationOnce(() => new Promise(() => {}))
        const { rerender } = render(renderIn('visible'))
        fireEvent.change(screen.getByLabelText(/upload new image/i), {
          target: { files: [mockFile('cat.jpg')] }
        })
        await waitFor(() =>
          expect(screen.getByRole('progressbar')).toHaveValue(80)
        )

        rerender(renderIn('hidden'))
        rerender(renderIn('visible'))

        await waitFor(() =>
          expect(uploadImageFileMock).toHaveBeenCalledTimes(2)
        )
        expect(screen.getByRole('progressbar')).toHaveValue(0)
      })
    })

    it('reports busy from the pick, before the preview has loaded', () => {
      // never loads, so the upload never starts
      global.Image = class {
        onload = null
        onerror = null
        set src(_value: string) {}
      } as unknown as typeof Image
      const onBusyChange = jest.fn()
      const { container } = render(
        <FileInputImage
          label='Upload new image'
          onBusyChange={onBusyChange}
        />
      )

      fireEvent.change(screen.getByLabelText(/upload new image/i), {
        target: { files: [mockFile('cat.jpg')] }
      })

      expect(onBusyChange).toHaveBeenLastCalledWith(true)
      expect(
        container.querySelector('[data-uploading]')
      ).not.toBeNull()
      expect(uploadImageFileMock).not.toHaveBeenCalled()
      // indeterminate, and focusable for a picker that can't close it
      const progress = screen.getByRole('progressbar', {
        name: 'Checking cat.jpg'
      })
      expect(progress).not.toHaveAttribute('value')
      expect(progress).toHaveAttribute('tabindex', '-1')
    })

    it('does not upload a file the checks refuse', () => {
      render(<FileInputImage label='Upload new image' />)

      fireEvent.change(screen.getByLabelText(/upload new image/i), {
        target: {
          files: [mockFile('huge.jpg', MAX_UPLOAD_FILE_SIZE + 1)]
        }
      })

      expect(uploadImageFileMock).not.toHaveBeenCalled()
    })
  })

  describe('several files', () => {
    beforeEach(() => {
      global.Image = LoadingImage as unknown as typeof Image
      uploadImageFileMock.mockClear()
    })

    it('takes one file unless extra files have somewhere to go', () => {
      const { rerender } = render(
        <FileInputImage label='Upload new image' />
      )
      expect(
        screen.getByLabelText(/upload new image/i)
      ).not.toHaveAttribute('multiple')

      rerender(
        <FileInputImage
          label='Upload new image'
          onExtraFiles={jest.fn()}
        />
      )
      expect(
        screen.getByLabelText(/upload new image/i)
      ).toHaveAttribute('multiple')
    })

    it('keeps the first picked file and passes the rest on', async () => {
      const onExtraFiles = jest.fn()
      const { container } = render(
        <FileInputImage
          label='Upload new image'
          onExtraFiles={onExtraFiles}
        />
      )
      const fileInput =
        screen.getByLabelText<HTMLInputElement>(/upload new image/i)
      const files = ['a.jpg', 'b.jpg', 'c.jpg'].map((name) =>
        mockFile(name)
      )

      fireEvent.change(fileInput, { target: { files } })

      expect(onExtraFiles).toHaveBeenCalledWith([files[1], files[2]])
      expect(Array.from(fileInput.files ?? [])).toEqual([files[0]])
      await waitFor(() =>
        expect(uploadImageFileMock).toHaveBeenCalledTimes(1)
      )
      expect(
        container.querySelector<HTMLInputElement>(
          'input[name="uploadFilename"]'
        )?.value
      ).toBe('a.jpg')
    })

    it('reports extra files the browser can’t pass on', () => {
      jest.mocked(setInputFiles).mockReturnValueOnce(false)
      const onExtraFiles = jest.fn()
      const onReject = jest.fn()
      render(
        <FileInputImage
          label='Upload new image'
          onExtraFiles={onExtraFiles}
          onReject={onReject}
        />
      )

      fireEvent.change(screen.getByLabelText(/upload new image/i), {
        target: { files: [mockFile('a.jpg'), mockFile('b.jpg')] }
      })

      expect(onExtraFiles).not.toHaveBeenCalled()
      expect(onReject.mock.calls).toEqual([
        [expect.stringMatching(/"b.jpg" couldn.t be added/), 'check']
      ])
    })

    it('takes an initial file as if picked, and uploads it', async () => {
      const file = mockFile('b.jpg')
      const { container } = render(
        <FileInputImage label='Upload new image' initialFile={file} />
      )

      expect(
        Array.from(
          container.querySelector<HTMLInputElement>(
            'input[type="file"]'
          )?.files ?? []
        )
      ).toEqual([file])
      await waitFor(() =>
        expect(uploadImageFileMock).toHaveBeenCalledWith(
          file,
          expect.anything()
        )
      )
      expect(
        await screen.findByRole('button', { name: /replace image/i })
      ).toBeInTheDocument()
      expect(
        container.querySelector<HTMLInputElement>(
          'input[name="uploadFilename"]'
        )?.value
      ).toBe('b.jpg')
    })

    it('reports a refused file, checked at once or once loaded', async () => {
      const onReject = jest.fn()
      const { rerender } = render(
        <FileInputImage
          label='Upload new image'
          initialFile={mockFile('notes.pdf', 1024, 'application/pdf')}
          onReject={onReject}
        />
      )
      expect(onReject).toHaveBeenCalledWith(
        expect.stringMatching(/"notes.pdf" isn.t a supported image/),
        'check'
      )
      // the caller shows it
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      global.Image = SmallImage as unknown as typeof Image
      rerender(
        <FileInputImage
          key='small'
          label='Upload new image'
          initialFile={mockFile('tiny.jpg')}
          onReject={onReject}
        />
      )
      await waitFor(() =>
        expect(onReject).toHaveBeenLastCalledWith(
          expect.stringMatching(/tiny.jpg/),
          'check'
        )
      )
    })

    it('reports a failed upload as its own stage', async () => {
      const errorSpy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      uploadImageFileMock.mockRejectedValueOnce(new Error('offline'))
      const onReject = jest.fn()
      render(
        <FileInputImage
          label='Upload new image'
          initialFile={mockFile('cat.jpg')}
          onReject={onReject}
        />
      )

      await waitFor(() =>
        expect(onReject).toHaveBeenCalledWith(
          expect.stringMatching(/"cat.jpg" couldn.t be uploaded/),
          'upload'
        )
      )
      errorSpy.mockRestore()
    })
  })

  it('does not mark the input required when the caller opts out', () => {
    render(
      <FileInputImage
        label='Upload new image'
        attributes={{ required: false }}
      />
    )

    expect(
      screen.getByLabelText(/upload new image/i)
    ).not.toBeRequired()
  })
})
