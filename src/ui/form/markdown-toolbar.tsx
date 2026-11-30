'use client'

import {
  BoldIcon,
  ItalicIcon,
  LinkIcon
} from '@heroicons/react/16/solid'
import { type RefObject, useState } from 'react'

import {
  insertLink,
  type MarkdownEdit,
  toggleEmphasis
} from '@/ui/form/markdown-edits'
import styles from '@/ui/form/markdown-toolbar.module.scss'

type Command = {
  label: string
  key: string
  Icon: typeof BoldIcon
  edit: (value: string, start: number, end: number) => MarkdownEdit
}

const commands: Command[] = [
  {
    label: 'Bold',
    key: 'b',
    Icon: BoldIcon,
    edit: (value, start, end) =>
      toggleEmphasis(value, start, end, '**')
  },
  {
    label: 'Italic',
    key: 'i',
    Icon: ItalicIcon,
    edit: (value, start, end) =>
      toggleEmphasis(value, start, end, '*')
  },
  { label: 'Link', key: 'k', Icon: LinkIcon, edit: insertLink }
]

function runCommand(textarea: HTMLTextAreaElement, command: Command) {
  const { start, end, text, selection } = command.edit(
    textarea.value,
    textarea.selectionStart,
    textarea.selectionEnd
  )
  const before = textarea.value
  const expected = before.slice(0, start) + text + before.slice(end)
  const { maxLength } = textarea
  // maxLength would cut the insert short, unbalancing the markers
  if (
    maxLength >= 0 &&
    expected.length > maxLength &&
    expected.length > before.length
  ) {
    return
  }
  textarea.focus()
  textarea.setSelectionRange(start, end)
  // execCommand keeps the native undo stack
  const isInserted =
    typeof document.execCommand === 'function' &&
    (text
      ? document.execCommand('insertText', false, text)
      : document.execCommand('delete'))
  if (!isInserted) {
    // no undo, and ignores maxLength (the server still caps it)
    textarea.setRangeText(text, start, end)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }
  if (textarea.value === expected) {
    textarea.setSelectionRange(...selection)
  }
}

/** Cmd/Ctrl+B, I and K on the textarea. */
export function handleMarkdownShortcut(
  event: React.KeyboardEvent<HTMLTextAreaElement>
) {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return
  if (event.shiftKey) return
  const command = commands.find(
    ({ key }) => key === event.key.toLowerCase()
  )
  if (!command) return
  event.preventDefault()
  runCommand(event.currentTarget, command)
}

/** Bold, italic and link buttons, as an ARIA toolbar. */
export function MarkdownToolbar({
  textareaRef,
  textareaId
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>
  textareaId: string
}) {
  const [activeIndex, setActiveIndex] = useState(0)

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const last = commands.length - 1
    const next = {
      ArrowRight: activeIndex === last ? 0 : activeIndex + 1,
      ArrowLeft: activeIndex === 0 ? last : activeIndex - 1,
      Home: 0,
      End: last
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    setActiveIndex(next)
    event.currentTarget.querySelectorAll('button')[next]?.focus()
  }

  return (
    <div
      role='toolbar'
      aria-label='Formatting'
      aria-controls={textareaId}
      className={styles.toolbar}
      onKeyDown={onKeyDown}
    >
      {commands.map((command, i) => {
        const { label, key, Icon } = command
        const upper = key.toUpperCase()
        return (
          <button
            key={key}
            type='button'
            className='button-outline button-sm button-icon'
            aria-label={label}
            aria-keyshortcuts={`Meta+${upper} Control+${upper}`}
            title={label}
            tabIndex={i === activeIndex ? 0 : -1}
            // keep focus (and the selection) in the textarea
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setActiveIndex(i)
              if (textareaRef.current) {
                runCommand(textareaRef.current, command)
              }
            }}
          >
            <Icon aria-hidden />
          </button>
        )
      })}
    </div>
  )
}
