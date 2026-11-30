import { render } from '@testing-library/react'

import { richTextElements } from '@/lib/rich-text/policy'
import { RichText } from '@/ui/rich-text/rich-text'

function renderText(text: string) {
  const { container } = render(<RichText text={text} />)
  return container.firstElementChild as HTMLElement
}

function tagsIn(root: HTMLElement) {
  return [
    ...new Set(
      [...root.querySelectorAll('*')].map((el) =>
        el.tagName.toLowerCase()
      )
    )
  ]
}

describe('RichText', () => {
  it('renders bold, italic and allowed links', () => {
    const root = renderText(
      '**bold** __also__ *it* _al_ [web](https://x.co) [site](/releases/a) [mail](mailto:a@b.co)'
    )
    expect(root.querySelector('strong')).toHaveTextContent('bold')
    expect(root.querySelectorAll('strong')).toHaveLength(2)
    expect(root.querySelectorAll('em')).toHaveLength(2)
    const links = [...root.querySelectorAll('a')]
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://x.co',
      '/releases/a',
      'mailto:a@b.co'
    ])
    expect(links.map((a) => a.getAttribute('rel'))).toEqual([
      'noreferrer',
      null,
      'noreferrer'
    ])
    expect(links[0]).not.toHaveAttribute('target')
  })

  it('renders only allowed elements from hostile input, as literal text', () => {
    const lines = [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      'a <b>tag</b> inline',
      '[js](javascript:alert(1))',
      '[tab](/&#9;/evil.com)',
      '[proto](//evil.com)',
      '[http](http://x.co)',
      '# h',
      '- li',
      '1. one',
      '> q',
      '---',
      '`code`',
      '    indented',
      '```',
      'fenced',
      '```',
      '![i](https://x.co/i.png)',
      '<https://x.co>',
      '[ref]',
      '',
      '[ref]: https://x.co',
      '',
      'setext',
      '==='
    ]
    const root = renderText(lines.join('\n\n'))

    expect(
      tagsIn(root).filter((tag) => !richTextElements.includes(tag))
    ).toEqual([])
    // the encoded tab arrives percent-encoded: a same-site path
    expect(
      [...root.querySelectorAll('a[href]')].map((a) =>
        a.getAttribute('href')
      )
    ).toEqual(['/%09/evil.com'])

    const text = root.textContent
    for (const literal of [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      'a <b>tag</b> inline',
      '# h',
      '- li',
      '1. one',
      '> q',
      '---',
      '`code`',
      '![i](https://x.co/i.png)',
      '<https://x.co>',
      '[ref]',
      '[ref]: https://x.co',
      '==='
    ]) {
      expect(text).toContain(literal)
    }
    // rejected links keep their text
    for (const label of ['js', 'tab', 'proto', 'http']) {
      expect(text).toContain(label)
    }
  })

  it('renders an escaped character literally', () => {
    expect(renderText('\\*not italic\\*')).toHaveTextContent(
      '*not italic*'
    )
    expect(
      renderText('\\*not italic\\*').querySelector('em')
    ).toBeNull()
  })

  it('keeps image syntax literal, even nested', () => {
    const root = renderText('see *![a](https://x.co/a.png)* here')
    expect(root.querySelector('a')).toBeNull()
    expect(root).toHaveTextContent(
      'see ![a](https://x.co/a.png) here'
    )
  })

  it('decodes references and escapes in literal image syntax', () => {
    const root = renderText('![R&amp;B \\*x\\*](https://x.co/a.png)')
    expect(root.querySelector('a')).toBeNull()
    expect(root).toHaveTextContent('![R&B *x*](https://x.co/a.png)')
  })

  it('keeps a link after an escaped "!"', () => {
    const root = renderText('\\![a](https://x.co)')
    expect(root).toHaveTextContent('!a')
    expect(root.querySelector('a')).toHaveAttribute(
      'href',
      'https://x.co'
    )
  })

  it('decodes character references', () => {
    expect(renderText('a &amp; &eacute;')).toHaveTextContent('a & é')
  })

  it('keeps intraword underscores literal', () => {
    const root = renderText('snake_case_name')
    expect(root.querySelector('em')).toBeNull()
    expect(root).toHaveTextContent('snake_case_name')
  })

  describe('line breaks', () => {
    it('keeps a single newline inside one paragraph', () => {
      const root = renderText('Track 1\nTrack 2\nTrack 3')
      const paragraphs = root.querySelectorAll('p')
      expect(paragraphs).toHaveLength(1)
      expect(paragraphs[0]?.textContent).toBe(
        'Track 1\nTrack 2\nTrack 3'
      )
    })

    it('starts a new paragraph after a blank line', () => {
      const root = renderText('One\n\nTwo')
      expect(
        [...root.querySelectorAll('p')].map((p) => p.textContent)
      ).toEqual(['One', 'Two'])
    })

    it('collapses runs of blank lines into one paragraph break', () => {
      const root = renderText('One\n\n\n\nTwo')
      expect(
        [...root.querySelectorAll('p')].map((p) => p.textContent)
      ).toEqual(['One', 'Two'])
    })

    it.each([
      ['two trailing spaces', 'One  \nTwo'],
      ['a trailing backslash', 'One\\\nTwo']
    ])('breaks once after %s', (_label, text) => {
      const root = renderText(text)
      expect(root.querySelector('br')).toBeNull()
      expect(root.querySelector('p')?.textContent).toBe('One\nTwo')
    })
  })
})
