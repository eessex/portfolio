import { render, screen } from '@testing-library/react'
import { Activity } from 'react'

import { useObjectUrl } from '@/ui/use-object-url'

function Preview({ file }: { file?: Blob | null }) {
  const url = useObjectUrl(file)
  return <output>{url ?? 'none'}</output>
}

describe('useObjectUrl', () => {
  let count = 0

  beforeEach(() => {
    count = 0
    URL.createObjectURL = jest.fn(() => `blob:url-${++count}`)
    URL.revokeObjectURL = jest.fn()
  })

  it('makes a URL for the file and revokes it on unmount', () => {
    const file = new Blob(['x'])
    const { unmount } = render(<Preview file={file} />)

    expect(screen.getByRole('status')).toHaveTextContent('blob:url-1')
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:url-1')
  })

  it('has none without a file', () => {
    render(<Preview />)
    expect(screen.getByRole('status')).toHaveTextContent('none')
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it("revokes the old file's URL when the file changes", () => {
    const { rerender } = render(<Preview file={new Blob(['a'])} />)
    rerender(<Preview file={new Blob(['b'])} />)

    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:url-1')
    expect(screen.getByRole('status')).toHaveTextContent('blob:url-2')
  })

  it('makes a fresh URL when a hidden Activity is shown again', () => {
    const file = new Blob(['x'])
    const ui = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <Preview file={file} />
      </Activity>
    )
    const { rerender } = render(ui('visible'))

    rerender(ui('hidden'))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:url-1')
    rerender(ui('visible'))

    expect(screen.getByRole('status')).toHaveTextContent('blob:url-2')
  })
})
