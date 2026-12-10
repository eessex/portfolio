import { firstField, focusFirstField } from '@/ui/form/first-field'

function fieldset(html: string) {
  const el = document.createElement('fieldset')
  el.innerHTML = html
  document.body.append(el)
  return el
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('firstField', () => {
  it('skips hidden inputs', () => {
    const el = fieldset(
      '<input type="hidden" name="id" /><input name="name" />'
    )

    expect(firstField(el)).toHaveAttribute('name', 'name')
  })

  it('finds selects and textareas', () => {
    expect(
      firstField(fieldset('<select name="type"></select>'))
    ).toHaveAttribute('name', 'type')
    expect(
      firstField(fieldset('<textarea name="notes"></textarea>'))
    ).toHaveAttribute('name', 'notes')
  })

  it('is null for a container with no fields', () => {
    expect(firstField(fieldset('<button>Save</button>'))).toBeNull()
    expect(firstField(undefined)).toBeNull()
    expect(firstField(null)).toBeNull()
  })
})

describe('focusFirstField', () => {
  it('focuses the first field', () => {
    const el = fieldset(
      '<input type="hidden" /><input name="a" /><input name="b" />'
    )

    focusFirstField(el)

    expect(document.activeElement).toHaveAttribute('name', 'a')
  })

  it('leaves focus alone without a field', () => {
    const button = document.createElement('button')
    document.body.append(button)
    button.focus()

    focusFirstField(fieldset('<p>Nothing</p>'))
    focusFirstField(undefined)

    expect(button).toHaveFocus()
  })
})
