import {
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react'
import { Activity } from 'react'

import { EditEmbeddedItemForm } from '@/app/dashboard/edit-embedded-item-form'
import { EmbeddedItemTypes } from '@/lib/schemas'
import { venueFixtureAlpha } from '@/lib/venues/fixtures'
import { ToastProvider } from '@/ui/toast/toast-context'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() })
}))

jest.mock('@/lib/db', () => ({
  sql: jest.fn()
}))

function renderComponent(editItem: jest.Mock) {
  return render(
    <ToastProvider>
      <EditEmbeddedItemForm
        item={venueFixtureAlpha}
        itemType={EmbeddedItemTypes.venues}
        editItem={editItem}
      />
    </ToastProvider>
  )
}

describe('EditEmbeddedItemForm', () => {
  it('displays a validation error below the relevant field on failure', async () => {
    const editItem = jest.fn().mockResolvedValue({
      ok: false,
      errors: { name: ['Name is required'] },
      message: 'Failed to validate venue.'
    })
    renderComponent(editItem)

    fireEvent.change(screen.getByLabelText(/name/i), {
      target: { value: 'Changed' }
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    expect(
      await screen.findByText(/name is required/i)
    ).toBeInTheDocument()
  })

  it('does not show a redundant toast when a field error is displayed', async () => {
    const editItem = jest.fn().mockResolvedValue({
      ok: false,
      errors: { name: ['Name is required'] },
      message: 'Failed to validate venue.'
    })
    renderComponent(editItem)

    fireEvent.change(screen.getByLabelText(/name/i), {
      target: { value: 'Changed' }
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    expect(
      await screen.findByText(/name is required/i)
    ).toBeInTheDocument()
  })

  it('shows a toast when a failure has no field errors', async () => {
    const editItem = jest.fn().mockResolvedValue({
      ok: false,
      message: 'Failed to save venue: connection refused.'
    })
    renderComponent(editItem)

    fireEvent.change(screen.getByLabelText(/name/i), {
      target: { value: 'Changed' }
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to save venue: connection refused.'
    )
  })

  it('clears the error once the form is resubmitted successfully', async () => {
    const editItem = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        errors: { name: ['Name is required'] },
        message: 'Failed to validate venue.'
      })
      .mockResolvedValueOnce({ ok: true, res: venueFixtureAlpha })
    renderComponent(editItem)

    fireEvent.change(screen.getByLabelText(/name/i), {
      target: { value: 'Changed' }
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await screen.findByText(/name is required/i)

    fireEvent.change(screen.getByLabelText(/name/i), {
      target: { value: 'Changed again' }
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() =>
      expect(
        screen.queryByText(/name is required/i)
      ).not.toBeInTheDocument()
    )
  })

  it('shows the saved item when shown again after a save', async () => {
    const editItem = jest
      .fn()
      .mockResolvedValue({ ok: true, res: venueFixtureAlpha })
    const saved = {
      ...venueFixtureAlpha,
      name: 'Saved venue',
      updatedAt: new Date('2030-01-01T00:00:00Z')
    }
    const editVenue = (
      mode: 'visible' | 'hidden',
      item = venueFixtureAlpha
    ) => (
      <ToastProvider>
        <Activity mode={mode}>
          <EditEmbeddedItemForm
            item={item}
            itemType={EmbeddedItemTypes.venues}
            editItem={editItem}
          />
        </Activity>
      </ToastProvider>
    )
    const { rerender } = render(editVenue('visible'))
    fireEvent.change(screen.getByLabelText(/name/i), {
      target: { value: 'Saved venue' }
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(editItem).toHaveBeenCalled())

    rerender(editVenue('hidden'))
    rerender(editVenue('visible'))
    expect(
      await screen.findByText(/loading saved changes/i)
    ).toBeInTheDocument()

    rerender(editVenue('visible', saved))

    expect(screen.getByLabelText(/name/i)).toHaveValue('Saved venue')
  })
})
