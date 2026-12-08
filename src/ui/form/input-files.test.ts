import { setInputFiles } from '@/ui/form/input-files'

describe('setInputFiles', () => {
  const originalDataTransfer = globalThis.DataTransfer

  afterEach(() => {
    globalThis.DataTransfer = originalDataTransfer
  })

  function fileInput() {
    const input = document.createElement('input')
    input.type = 'file'
    return input
  }

  it('reports false where DataTransfer is missing', () => {
    expect(globalThis.DataTransfer).toBeUndefined()
    expect(setInputFiles(fileInput(), [new File([], 'a.jpg')])).toBe(
      false
    )
  })

  it('builds the FileList from the files and sets it', () => {
    const added: File[] = []
    // jsdom takes only its own FileList
    const fileList = fileInput().files
    globalThis.DataTransfer = class {
      items = { add: (file: File) => added.push(file) }
      files = fileList
    } as unknown as typeof DataTransfer
    const input = fileInput()
    const files = [new File([], 'a.jpg'), new File([], 'b.jpg')]

    expect(setInputFiles(input, files)).toBe(true)
    expect(added).toEqual(files)
    expect(input.files).toBe(fileList)
  })

  it('reports false when the input refuses the list', () => {
    globalThis.DataTransfer = class {
      items = { add: () => {} }
      files = []
    } as unknown as typeof DataTransfer

    expect(setInputFiles(fileInput(), [new File([], 'a.jpg')])).toBe(
      false
    )
  })
})
