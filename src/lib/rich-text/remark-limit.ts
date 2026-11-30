/// <reference types="remark-parse" />
import type { Plugin } from 'unified'

// names as of micromark 4.0.3
export const disabledConstructs = [
  'autolink',
  'blockQuote',
  'codeFenced',
  'codeIndented',
  'codeText',
  'definition',
  'headingAtx',
  'htmlFlow',
  'htmlText',
  'labelStartImage',
  'list',
  'setextUnderline',
  'thematicBreak'
]

type MdNode = {
  type: string
  value?: string
  url?: string
  title?: string | null
  children?: MdNode[]
  position?: {
    start: { offset?: number }
    end: { offset?: number }
  }
}

// an odd run of backslashes escapes the "!"
function isUnescapedBang(source: string, index: number) {
  if (source[index] !== '!') return false
  let slashes = 0
  while (source[index - 1 - slashes] === '\\') slashes++
  return slashes % 2 === 0
}

// with labelStartImage off, `![a](b)` parses as "!" + link
function keepImagesLiteral(node: MdNode, source: string) {
  if (!node.children) return
  node.children = node.children.flatMap((child): MdNode[] => {
    keepImagesLiteral(child, source)
    const start = child.position?.start.offset
    if (
      child.type !== 'link' ||
      start === undefined ||
      !isUnescapedBang(source, start - 1)
    ) {
      return [child]
    }
    // from the parsed node, so escapes decode as elsewhere
    const title = child.title ? ` "${child.title}"` : ''
    return [
      { type: 'text', value: '[' },
      ...(child.children ?? []),
      { type: 'text', value: `](${child.url ?? ''}${title})` }
    ]
  })
}

export const remarkLimit: Plugin = function () {
  const data = this.data()
  const extensions = (data.micromarkExtensions ??= [])
  extensions.push({ disable: { null: disabledConstructs } })
  return (tree, file) => {
    keepImagesLiteral(tree as MdNode, String(file))
  }
}
