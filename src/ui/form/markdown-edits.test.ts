import {
  insertLink,
  type MarkdownEdit,
  toggleEmphasis
} from '@/ui/form/markdown-edits'

// applies an edit; `[` and `]` mark the resulting selection
function apply(value: string, edit: MarkdownEdit) {
  const next =
    value.slice(0, edit.start) + edit.text + value.slice(edit.end)
  const [from, to] = edit.selection
  return `${next.slice(0, from)}[${next.slice(from, to)}]${next.slice(to)}`
}

// `[` and `]` in `marked` give the selection
function toggle(marked: string, marker: '**' | '*') {
  const start = marked.indexOf('[')
  const end = marked.indexOf(']') - 1
  const value = marked.replace('[', '').replace(']', '')
  return apply(value, toggleEmphasis(value, start, end, marker))
}

describe('toggleEmphasis', () => {
  it.each([
    ['a [word] b', '**', 'a **[word]** b'],
    ['a [word] b', '*', 'a *[word]* b'],
    ['a [] b', '**', 'a **[]** b'],
    ['a [] b', '*', 'a *[]* b']
  ])('wraps %j in %s', (marked, marker, expected) => {
    expect(toggle(marked, marker as '**' | '*')).toBe(expected)
  })

  it.each([
    ['a **[word]** b', '**', 'a [word] b'],
    ['a [**word**] b', '**', 'a [word] b'],
    ['a *[word]* b', '*', 'a [word] b'],
    ['a [*word*] b', '*', 'a [word] b'],
    ['a **[]** b', '**', 'a [] b']
  ])('unwraps %j from %s', (marked, marker, expected) => {
    expect(toggle(marked, marker as '**' | '*')).toBe(expected)
  })

  it('tells bold and italic apart', () => {
    expect(toggle('**[word]**', '*')).toBe('***[word]***')
    expect(toggle('*[word]*', '**')).toBe('***[word]***')
    expect(toggle('***[word]***', '*')).toBe('**[word]**')
    expect(toggle('***[word]***', '**')).toBe('*[word]*')
  })

  it('unwraps only markers that pair', () => {
    expect(toggle('[*a* and *b*]', '*')).toBe('*[*a* and *b*]*')
    expect(toggle('[**a** and **b**]', '**')).toBe(
      '**[**a** and **b**]**'
    )
    expect(toggle('**a**[x]**b**', '**')).toBe('**a****[x]****b**')
  })

  it('unwraps underscore markers', () => {
    expect(toggle('a _[word]_ b', '*')).toBe('a [word] b')
  })

  it('leaves edge whitespace outside the markers', () => {
    expect(toggle('a[ word ]b', '**')).toBe('a **[word]** b')
  })
})

describe('insertLink', () => {
  it('wraps the selection as link text and selects the URL', () => {
    const value = 'see Bandcamp now'
    expect(apply(value, insertLink(value, 4, 12))).toBe(
      'see [Bandcamp]([https://]) now'
    )
  })

  it('escapes brackets in the link text', () => {
    const value = 'Live [2024]'
    expect(apply(value, insertLink(value, 0, value.length))).toBe(
      '[Live \\[2024\\]]([https://])'
    )
    expect(apply('a\\', insertLink('a\\', 0, 2))).toBe(
      '[a\\\\]([https://])'
    )
  })

  it('inserts an empty link after a selection across paragraphs', () => {
    const value = 'a\n\nb'
    expect(apply(value, insertLink(value, 0, 4))).toBe(
      'a\n\nb[]([https://])'
    )
  })

  it('inserts an empty link with nothing selected', () => {
    expect(apply('ab', insertLink('ab', 1, 1))).toBe(
      'a[]([https://])b'
    )
  })
})
