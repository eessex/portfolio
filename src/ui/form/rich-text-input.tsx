'use client'

import { useId, useRef } from 'react'

import { Input, type InputProps } from '@/ui/form/input'
import {
  handleMarkdownShortcut,
  MarkdownToolbar
} from '@/ui/form/markdown-toolbar'

type RichTextInputProps = Omit<
  InputProps<HTMLTextAreaElement>,
  'description' | 'onKeyDown' | 'ref' | 'toolbar'
>

/** A description textarea with the markdown toolbar. */
export function RichTextInput({
  attributes,
  ...props
}: RichTextInputProps) {
  const autoId = useId()
  const id = attributes?.id ?? autoId
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  return (
    <Input
      {...props}
      as='textarea'
      attributes={{ ...attributes, id }}
      onKeyDown={handleMarkdownShortcut}
      ref={(el) => {
        textareaRef.current = el
      }}
      toolbar={
        <MarkdownToolbar textareaRef={textareaRef} textareaId={id} />
      }
    />
  )
}
