import { fireEvent, render, screen } from '@testing-library/react'

import { RichTextInput } from '@/ui/form/rich-text-input'

function setup(value = 'a word b', maxLength?: number) {
  const onChange = jest.fn()
  render(
    <RichTextInput
      attributes={{ name: 'description', maxLength }}
      defaultValue={value}
      label='Description'
      onChange={onChange}
    />
  )
  const textarea = screen.getByRole('textbox', {
    name: /^Description/
  }) as HTMLTextAreaElement
  return { textarea, onChange }
}

function select(textarea: HTMLTextAreaElement, text: string) {
  const start = textarea.value.indexOf(text)
  textarea.focus()
  textarea.setSelectionRange(start, start + text.length)
}

function selected(textarea: HTMLTextAreaElement) {
  return textarea.value.slice(
    textarea.selectionStart,
    textarea.selectionEnd
  )
}

describe('RichTextInput', () => {
  it('wraps the selection in bold from the button', () => {
    const { textarea, onChange } = setup()
    select(textarea, 'word')
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }))
    expect(textarea.value).toBe('a **word** b')
    expect(selected(textarea)).toBe('word')
    expect(textarea).toHaveFocus()
    expect(onChange).toHaveBeenCalled()
  })

  it('unwraps on a second press', () => {
    const { textarea } = setup()
    select(textarea, 'word')
    const italic = screen.getByRole('button', { name: 'Italic' })
    fireEvent.click(italic)
    expect(textarea.value).toBe('a *word* b')
    fireEvent.click(italic)
    expect(textarea.value).toBe('a word b')
    expect(selected(textarea)).toBe('word')
  })

  it('inserts an empty pair with the cursor between', () => {
    const { textarea } = setup('ab')
    textarea.focus()
    textarea.setSelectionRange(1, 1)
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }))
    expect(textarea.value).toBe('a****b')
    expect(textarea.selectionStart).toBe(3)
    expect(textarea.selectionEnd).toBe(3)
  })

  it('skips an edit that would pass maxLength', () => {
    const { textarea } = setup('a word b', 10)
    select(textarea, 'word')
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }))
    expect(textarea.value).toBe('a word b')
  })

  it('makes a link and selects the URL placeholder', () => {
    const { textarea } = setup()
    select(textarea, 'word')
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))
    expect(textarea.value).toBe('a [word](https://) b')
    expect(selected(textarea)).toBe('https://')
  })

  it.each([
    ['b', { metaKey: true }, 'a **word** b'],
    ['i', { ctrlKey: true }, 'a *word* b'],
    ['k', { metaKey: true }, 'a [word](https://) b']
  ])('runs Cmd/Ctrl+%s', (key, modifiers, expected) => {
    const { textarea } = setup()
    select(textarea, 'word')
    // fireEvent returns false when the default was prevented
    const isDefaultAllowed = fireEvent.keyDown(textarea, {
      key,
      ...modifiers
    })
    expect(isDefaultAllowed).toBe(false)
    expect(textarea.value).toBe(expected)
  })

  it('ignores the keys without a modifier, or with Shift', () => {
    const { textarea } = setup()
    select(textarea, 'word')
    fireEvent.keyDown(textarea, { key: 'b' })
    fireEvent.keyDown(textarea, {
      key: 'B',
      metaKey: true,
      shiftKey: true
    })
    expect(textarea.value).toBe('a word b')
  })

  it('is one tab stop, with arrow keys between buttons', () => {
    setup()
    const toolbar = screen.getByRole('toolbar', {
      name: 'Formatting'
    })
    const [bold, italic, link] = screen.getAllByRole('button')
    expect(bold).toHaveAttribute('tabindex', '0')
    expect(italic).toHaveAttribute('tabindex', '-1')
    expect(bold).toHaveAttribute(
      'aria-keyshortcuts',
      'Meta+B Control+B'
    )

    bold!.focus()
    fireEvent.keyDown(toolbar, { key: 'ArrowLeft' })
    expect(link).toHaveFocus()
    expect(link).toHaveAttribute('tabindex', '0')
    fireEvent.keyDown(toolbar, { key: 'ArrowRight' })
    expect(bold).toHaveFocus()
  })
})
