import { fromMarkdown } from 'mdast-util-from-markdown'

import { disabledConstructs } from '@/lib/rich-text/remark-limit'

/** Replace `[start, end)` with `text`, then select `selection`. */
export type MarkdownEdit = {
  start: number
  end: number
  text: string
  selection: [number, number]
}

export type EmphasisMarker = '**' | '*'

type Range = [number, number]

type MdNode = {
  type: string
  children?: MdNode[]
  position?: { start: { offset?: number }; end: { offset?: number } }
}

// an emphasis span plus the ranges selecting its content
type Span = { start: number; end: number; contents: Range[] }

const markerSizes: Record<string, number> = { strong: 2, emphasis: 1 }

function offsets(node: MdNode): Range | undefined {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  return start === undefined || end === undefined
    ? undefined
    : [start, end]
}

// parsed as RichText does, so only markers that pair count
function emphasisSpans(value: string, type: string) {
  const spans: Span[] = []
  const visit = (node: MdNode) => {
    const range = offsets(node)
    if (node.type === type && range) {
      const size = markerSizes[type]!
      let content: Range = [range[0] + size, range[1] - size]
      const contents = [content]
      // `***a***`: the inner span's content selects the outer one too
      let current = node
      while (current.children?.length === 1) {
        const child = current.children[0]!
        const childRange = offsets(child)
        const childSize = markerSizes[child.type]
        if (
          !childSize ||
          childRange?.[0] !== content[0] ||
          childRange[1] !== content[1]
        ) {
          break
        }
        content = [content[0] + childSize, content[1] - childSize]
        contents.push(content)
        current = child
      }
      spans.push({ start: range[0], end: range[1], contents })
    }
    node.children?.forEach(visit)
  }
  visit(
    fromMarkdown(value, {
      extensions: [{ disable: { null: disabledConstructs } }]
    }) as MdNode
  )
  return spans
}

/** Wraps the selection in `marker`, or unwraps a span it already marks. */
export function toggleEmphasis(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  marker: EmphasisMarker
): MarkdownEdit {
  // `**word **` doesn't render, so leave edge spaces outside
  let start = selectionStart
  let end = selectionEnd
  while (start < end && /\s/.test(value[start]!)) start++
  while (end > start && /\s/.test(value[end - 1]!)) end--

  const size = marker.length

  // an empty pair doesn't parse as a span
  if (
    start === end &&
    starsBefore(value, start) === size &&
    starsAfter(value, end) === size
  ) {
    return {
      start: start - size,
      end: end + size,
      text: '',
      selection: [start - size, start - size]
    }
  }

  const type = marker === '**' ? 'strong' : 'emphasis'
  for (const span of emphasisSpans(value, type)) {
    const isOuter = span.start === start && span.end === end
    const isContent = span.contents.some(
      ([from, to]) => from === start && to === end
    )
    if (!isOuter && !isContent) continue
    const text = value.slice(span.start + size, span.end - size)
    return {
      start: span.start,
      end: span.end,
      text,
      selection: isOuter
        ? [start, end - size * 2]
        : [start - size, end - size]
    }
  }

  return {
    start,
    end,
    text: `${marker}${value.slice(start, end)}${marker}`,
    selection: [start + size, end + size]
  }
}

// keeps existing escapes; a bare bracket or trailing `\` breaks the label
function escapeLabel(label: string) {
  return label.replace(/\\[\s\S]|[[\]]|\\$/g, (match) =>
    match.length === 2 ? match : `\\${match}`
  )
}

/** Wraps the selection as link text and selects the URL placeholder. */
export function insertLink(
  value: string,
  selectionStart: number,
  selectionEnd: number
): MarkdownEdit {
  const selected = value.slice(selectionStart, selectionEnd)
  // a link can't span paragraphs: insert an empty one after
  const isMultiParagraph = /\n[ \t]*\n/.test(selected)
  const start = isMultiParagraph ? selectionEnd : selectionStart
  const label = isMultiParagraph ? '' : escapeLabel(selected)
  const placeholder = 'https://'
  const urlStart = start + label.length + 3
  return {
    start,
    end: selectionEnd,
    text: `[${label}](${placeholder})`,
    selection: [urlStart, urlStart + placeholder.length]
  }
}

function starsBefore(value: string, index: number) {
  let count = 0
  while (value[index - 1 - count] === '*') count++
  return count
}

function starsAfter(value: string, index: number) {
  let count = 0
  while (value[index + count] === '*') count++
  return count
}
