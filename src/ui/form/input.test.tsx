import { fireEvent, render, screen } from '@testing-library/react'

import { Input } from '@/ui/form/input'

describe('Input', () => {
  describe('dirty state', () => {
    it('is not dirty on initial render', () => {
      render(<Input label='URL' attributes={{ name: 'url' }} />)

      expect(screen.getByLabelText(/url/i)).not.toHaveClass('dirty')
    })

    it('does not mark dirty while typing, before any blur', () => {
      render(<Input label='URL' attributes={{ name: 'url' }} />)
      const input = screen.getByLabelText(/url/i)

      fireEvent.change(input, { target: { value: 'h' } })

      expect(input).not.toHaveClass('dirty')
    })

    it('marks dirty once the changed field is blurred', () => {
      render(<Input label='URL' attributes={{ name: 'url' }} />)
      const input = screen.getByLabelText(/url/i)

      fireEvent.change(input, { target: { value: 'h' } })
      fireEvent.blur(input)

      expect(input).toHaveClass('dirty')
    })

    it('does not mark dirty on blur when the value is unchanged', () => {
      render(
        <Input
          label='URL'
          attributes={{ name: 'url' }}
          defaultValue='https://example.com'
        />
      )
      const input = screen.getByLabelText(/url/i)

      fireEvent.blur(input)

      expect(input).not.toHaveClass('dirty')
    })
  })

  describe('validation text and errors', () => {
    it('associates validation text with the input via aria-describedby', () => {
      render(
        <Input
          label='URL'
          attributes={{ name: 'url' }}
          validationText='Enter a valid URL'
        />
      )
      const input = screen.getByLabelText(/url/i)
      const hint = screen.getByText('Enter a valid URL')

      expect(input).toHaveAttribute(
        'aria-describedby',
        expect.stringContaining(hint.id)
      )
    })

    it('visually hides the validation text but keeps it for AT when an error is shown', () => {
      render(
        <Input
          label='URL'
          attributes={{ name: 'url' }}
          validationText='Enter a valid URL'
          errors={['Invalid url']}
        />
      )
      const input = screen.getByLabelText(/url/i)
      const hint = screen.getByText('Enter a valid URL')
      const error = screen.getByRole('alert')

      // still in the DOM and referenced, but hidden from sighted users
      expect(hint).toBeInTheDocument()
      expect(hint).toHaveClass('visually-hidden')
      expect(error).toHaveTextContent('Invalid url.')
      expect(input).toHaveAttribute(
        'aria-describedby',
        expect.stringContaining(hint.id)
      )
      expect(input).toHaveAttribute(
        'aria-describedby',
        expect.stringContaining(error.id)
      )
    })

    it('keeps a caller’s aria-describedby after its own ids', () => {
      render(
        <Input
          label='URL'
          attributes={{ name: 'url', 'aria-describedby': 'hint' }}
          validationText='Enter a valid URL'
          errors={['Invalid url']}
        />
      )

      expect(screen.getByLabelText(/url/i)).toHaveAttribute(
        'aria-describedby',
        `${screen.getByText('Enter a valid URL').id} ${
          screen.getByRole('alert').id
        } hint`
      )
    })
  })

  describe('onBlur prop', () => {
    it('calls the passed onBlur handler', () => {
      const onBlur = jest.fn()
      render(
        <Input
          label='URL'
          attributes={{ name: 'url' }}
          onBlur={onBlur}
        />
      )

      fireEvent.blur(screen.getByLabelText(/url/i))

      expect(onBlur).toHaveBeenCalledTimes(1)
    })
  })

  describe('toolbar', () => {
    it('puts the label and toolbar in one row before the input', () => {
      render(
        <Input
          as='textarea'
          label='Notes'
          toolbar={<div role='toolbar' aria-label='Tools' />}
        />
      )
      const label = screen.getByText('Notes').closest('label')!
      const toolbar = screen.getByRole('toolbar', { name: 'Tools' })

      expect(label.parentElement).toBe(toolbar.parentElement)
      expect(label.parentElement).toHaveClass('label-row')
      expect(label.parentElement!.nextElementSibling).toBe(
        screen.getByRole('textbox')
      )
    })

    it('leaves the label unwrapped without a toolbar', () => {
      render(<Input as='textarea' label='Notes' />)
      const label = screen.getByText('Notes').closest('label')!

      expect(label.nextElementSibling).toBe(
        screen.getByRole('textbox')
      )
    })
  })
})
