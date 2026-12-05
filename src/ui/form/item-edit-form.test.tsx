import {
  act,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react'
import { Activity } from 'react'

import type { FormResponse } from '@/lib/types'
import { ItemEditForm } from '@/ui/form/item-edit-form'
import { SAVED_ITEM_TIMEOUT_MS } from '@/ui/form/rebuild-after-save'

const mockPush = jest.fn()
const mockRefresh = jest.fn()
const mockReplace = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: jest.fn(() => ({
    push: mockPush,
    refresh: mockRefresh,
    replace: mockReplace
  }))
}))

jest.mock('@/ui/toast/toast-context', () => ({
  useToast: () => ({
    addSuccessMessage: jest.fn(),
    addErrorMessage: jest.fn()
  })
}))

type Saved = { slug: string }

const savedResponse: FormResponse<Saved> = {
  ok: true,
  res: { slug: 'saved' }
}

function Editor({
  action,
  mode = 'visible',
  version,
  createdInPlaceHref
}: {
  action: (formData: FormData) => Promise<FormResponse<Saved>>
  mode?: 'visible' | 'hidden'
  version?: Date
  createdInPlaceHref?: string
}) {
  return (
    <Activity mode={mode}>
      <ItemEditForm<Saved>
        path='releases'
        action={action}
        version={version}
        createdInPlaceHref={createdInPlaceHref}
      >
        <input name='title' aria-label='Title' />
      </ItemEditForm>
    </Activity>
  )
}

async function typeAndSave(value: string) {
  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
}

describe('ItemEditForm', () => {
  beforeEach(() => jest.clearAllMocks())

  it('opens the saved item after a save', async () => {
    const action = jest.fn().mockResolvedValue(savedResponse)
    render(<Editor action={action} />)

    await typeAndSave('A title')

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith('/releases/saved')
    )
  })

  it('starts a new item over when shown again after a save', async () => {
    const action = jest.fn().mockResolvedValue(savedResponse)
    const { rerender } = render(<Editor action={action} />)
    await typeAndSave('A title')
    await waitFor(() => expect(mockPush).toHaveBeenCalled())

    rerender(<Editor action={action} mode='hidden' />)
    rerender(<Editor action={action} />)

    await waitFor(() =>
      expect(screen.getByLabelText('Title')).toHaveValue('')
    )
    expect(mockRefresh).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('opens an in-place create when shown again', async () => {
    const action = jest.fn().mockResolvedValue(savedResponse)
    const { rerender } = render(
      <Editor action={action} createdInPlaceHref='/about' />
    )
    await typeAndSave('A title')
    await waitFor(() => expect(mockPush).toHaveBeenCalled())

    rerender(
      <Editor
        action={action}
        createdInPlaceHref='/about'
        mode='hidden'
      />
    )
    rerender(<Editor action={action} createdInPlaceHref='/about' />)

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith('/about')
    )
    expect(
      screen.getByText(/loading saved changes/i)
    ).toBeInTheDocument()
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  it('retries an in-place create by going there again', async () => {
    const action = jest.fn().mockResolvedValue(savedResponse)
    const { rerender } = render(
      <Editor action={action} createdInPlaceHref='/about' />
    )
    await typeAndSave('A title')
    await waitFor(() => expect(mockPush).toHaveBeenCalled())

    jest.useFakeTimers()
    try {
      rerender(
        <Editor
          action={action}
          createdInPlaceHref='/about'
          mode='hidden'
        />
      )
      rerender(<Editor action={action} createdInPlaceHref='/about' />)
      act(() => jest.advanceTimersByTime(SAVED_ITEM_TIMEOUT_MS))
      fireEvent.click(
        screen.getByRole('button', { name: 'Try again' })
      )

      expect(mockReplace).toHaveBeenCalledTimes(2)
      expect(mockRefresh).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  it('waits for the saved item before showing an edit form again', async () => {
    const before = new Date('2026-01-01T00:00:00Z')
    const after = new Date('2026-01-02T00:00:00Z')
    const action = jest.fn().mockResolvedValue(savedResponse)
    const { rerender } = render(
      <Editor action={action} version={before} />
    )
    await typeAndSave('Edited')
    await waitFor(() => expect(mockPush).toHaveBeenCalled())

    rerender(
      <Editor action={action} version={before} mode='hidden' />
    )
    rerender(<Editor action={action} version={before} />)

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1))
    expect(
      screen.getByText(/loading saved changes/i)
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument()

    // the refresh brings the saved item
    rerender(<Editor action={action} version={after} />)

    expect(screen.getByLabelText('Title')).toHaveValue('')
  })

  it('offers a retry when the saved item never comes', async () => {
    const before = new Date('2026-01-01T00:00:00Z')
    const action = jest.fn().mockResolvedValue(savedResponse)
    const { rerender } = render(
      <Editor action={action} version={before} />
    )
    await typeAndSave('Edited')
    await waitFor(() => expect(mockPush).toHaveBeenCalled())

    jest.useFakeTimers()
    try {
      rerender(
        <Editor action={action} version={before} mode='hidden' />
      )
      rerender(<Editor action={action} version={before} />)
      act(() => jest.advanceTimersByTime(SAVED_ITEM_TIMEOUT_MS))

      expect(screen.getByRole('alert')).toHaveTextContent(
        /couldn.t load the saved changes/i
      )
      fireEvent.click(
        screen.getByRole('button', { name: 'Try again' })
      )

      expect(mockRefresh).toHaveBeenCalledTimes(2)
      expect(
        screen.getByText(/loading saved changes/i)
      ).toBeInTheDocument()
    } finally {
      jest.useRealTimers()
    }
  })

  it('waits until hidden to rebuild when the saved item arrives early', async () => {
    const before = new Date('2026-01-01T00:00:00Z')
    const after = new Date('2026-01-02T00:00:00Z')
    const action = jest.fn().mockResolvedValue(savedResponse)
    const { rerender } = render(
      <Editor action={action} version={before} />
    )
    await typeAndSave('Edited')
    await waitFor(() => expect(mockPush).toHaveBeenCalled())

    // the action's revalidated props, before the push lands
    rerender(<Editor action={action} version={after} />)

    expect(screen.getByLabelText('Title')).toHaveValue('Edited')
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  it('rebuilds at once if the saved item arrived before hiding', async () => {
    const before = new Date('2026-01-01T00:00:00Z')
    const after = new Date('2026-01-02T00:00:00Z')
    const action = jest.fn().mockResolvedValue(savedResponse)
    const { rerender } = render(
      <Editor action={action} version={before} />
    )
    await typeAndSave('Edited')
    await waitFor(() => expect(mockPush).toHaveBeenCalled())

    rerender(<Editor action={action} version={after} />)
    rerender(<Editor action={action} version={after} mode='hidden' />)
    rerender(<Editor action={action} version={after} />)

    expect(
      screen.queryByText(/loading saved changes/i)
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText('Title')).toHaveValue('')
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  it('keeps the form as it was after a failed save', async () => {
    const action = jest
      .fn()
      .mockResolvedValue({ ok: false, message: 'Nope' })
    const { rerender } = render(<Editor action={action} />)
    await typeAndSave('Unsaved')
    await waitFor(() => expect(action).toHaveBeenCalled())

    rerender(<Editor action={action} mode='hidden' />)
    rerender(<Editor action={action} />)

    expect(screen.getByLabelText('Title')).toHaveValue('Unsaved')
    expect(mockPush).not.toHaveBeenCalled()
  })
})
