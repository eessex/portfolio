import { type RefObject, useEffect, useRef, useState } from 'react'

import type { EmbeddedItem, PageItemClient } from '@/lib/types'
import type { FileRejectStage } from '@/ui/form/file-input-image'
import type { Draft } from '@/ui/item-picker/item-picker-entry'
import type { useEntryValidation } from '@/ui/item-picker/use-entry-validation'
import type { ItemPickerEntries } from '@/ui/item-picker/use-item-picker-entries'
import type { FocusTarget } from '@/ui/item-picker/use-pending-focus'

type NewDraft<TEmbeddedItem, TPage> = Extract<
  Draft<TEmbeddedItem, TPage>,
  { kind: 'new' }
>

type UseFileDraftsOptions<
  TEmbeddedItem extends EmbeddedItem,
  TPage extends PageItemClient
> = {
  picker: Pick<
    ItemPickerEntries<TEmbeddedItem, TPage>,
    | 'entries'
    | 'entryIndex'
    | 'openDraft'
    | 'stableDrafts'
    | 'saveDraft'
    | 'editDraft'
    | 'addNew'
    | 'addFileDrafts'
    | 'removeEntry'
  >
  validation: Pick<
    ReturnType<typeof useEntryValidation>,
    'hasEntryContent' | 'hasFileDetails' | 'getFieldset'
  >
  /** the picker's root, for the form's first invalid field */
  rootRef: RefObject<HTMLElement | null>
  /**
   * `usePendingFocus`'s: call that hook before this one, since its
   * effect must run first to keep a request made here for the next
   * commit (the "collapses straight to a chip" test fails otherwise)
   */
  requestFocus: (target: FocusTarget) => void
}

/**
 * A multi picker's multi-file picks: each extra file becomes its own
 * draft, collapsed to its chip once mounted while its upload carries
 * on hidden, and refused files' messages are kept (`fileErrors`) until
 * the next pick or editor.
 *
 * `endFilePick` and `reopenDraft` apply to every picker: moving to
 * another editor ends the last pick.
 */
export function useFileDrafts<
  TEmbeddedItem extends EmbeddedItem,
  TPage extends PageItemClient
>({
  picker: {
    entries,
    entryIndex,
    openDraft,
    stableDrafts,
    saveDraft,
    editDraft,
    addNew,
    addFileDrafts,
    removeEntry
  },
  validation: { hasEntryContent, hasFileDetails, getFieldset },
  rootRef,
  requestFocus
}: UseFileDraftsOptions<TEmbeddedItem, TPage>) {
  // Drafts from a multi-file pick, saved once mounted.
  const fileDraftIds = useRef(new Set<string>())
  // Refused files' messages, until the next pick or editor.
  const [fileErrors, setFileErrors] = useState<string[]>([])
  // The entry a multi-file pick went into, until edited or closed.
  const pickSourceId = useRef<string | null>(null)

  // collapse each to its chip; its upload carries on hidden
  useEffect(() => {
    for (const tempId of fileDraftIds.current) {
      const entry = entries.find(
        (s): s is NewDraft<TEmbeddedItem, TPage> =>
          s.kind === 'new' && s.tempId === tempId
      )
      if (!entry) continue
      fileDraftIds.current.delete(tempId)
      if (saveDraft(entry, entryIndex(entry))) continue
      // never shown, so it can't stay open
      removeEntry(entry)
      setFileErrors((current) => [
        ...current,
        `"${entry.file?.name}" couldn't be added. Choose it again.`
      ])
    }
  }, [entries, entryIndex, saveDraft, removeEntry])

  /** The user moved to another editor: the last pick is done with. */
  function endFilePick() {
    setFileErrors([])
    pickSourceId.current = null
  }

  function reopenDraft(entry: Draft<TEmbeddedItem, TPage>): boolean {
    if (!editDraft(entry)) return false
    endFilePick()
    return true
  }

  function handleAddFiles(
    source: Draft<TEmbeddedItem, TPage>,
    files: File[]
  ) {
    pickSourceId.current = source.tempId
    addFileDrafts(files, source).forEach((tempId) =>
      fileDraftIds.current.add(tempId)
    )
  }

  function handleFileReject(
    entry: Draft<TEmbeddedItem, TPage>,
    message: string,
    stage: FileRejectStage
  ) {
    // an open editor stays, to pick another file
    const isCollapsed =
      fileDraftIds.current.delete(entry.tempId) || entry.isSaved
    const isKept = isCollapsed && hasFileDetails(entry.tempId)
    setFileErrors((current) => [
      ...current,
      isKept
        ? `${message} Edit its entry to keep the details you entered.`
        : message
    ])
    if (!isCollapsed || entry.kind !== 'new') return
    if (!isKept) removeEntry(entry)
    // a late upload failure leaves the open image alone
    if (stage === 'check') collapsePickSource()
  }

  /** Leaves a blank file input for a pick's errors to sit under. */
  function collapsePickSource() {
    const source = openDraft
    if (!source || source.tempId !== pickSourceId.current) return
    // its own file was refused: it's already blank
    if (!hasEntryContent(source.tempId)) return
    // once, though several refusals can land in one commit
    pickSourceId.current = null
    // <body>: the picked input hides behind its preview
    const focused = document.activeElement
    const isFocusMoved =
      !focused ||
      focused === document.body ||
      !!getFieldset(source.tempId)?.contains(focused)
    // not `closeDraft`: it refuses a draft still uploading
    if (!saveDraft(source, entryIndex(source))) return
    const tempId = addNew()
    if (isFocusMoved) requestFocus({ kind: 'create', tempId })
  }

  /** A chip left without its file would block submit unseen. */
  function reopenInvalidDraft(event: React.InvalidEvent) {
    const target = event.target
    if (
      !(target instanceof HTMLInputElement) ||
      target.type !== 'file'
    )
      return
    const entry = stableDrafts.find(
      (draft) =>
        draft.isSaved && getFieldset(draft.tempId)?.contains(target)
    )
    if (!entry) return
    // the browser focuses the form's first invalid field
    const firstInvalid = (
      target.form ?? rootRef.current
    )?.querySelector(
      'input:invalid, select:invalid, textarea:invalid'
    )
    if (firstInvalid !== target || !reopenDraft(entry)) return
    setFileErrors([target.validationMessage || 'Choose a file.'])
    requestFocus({ kind: 'create', tempId: entry.tempId })
  }

  // capture: runs before the input's own handler reports refusals
  function handleChangeCapture(event: React.ChangeEvent) {
    // an editor being typed in mustn't collapse
    pickSourceId.current = null
    if (
      event.target instanceof HTMLInputElement &&
      event.target.type === 'file'
    ) {
      setFileErrors([])
    }
  }

  return {
    fileErrors,
    endFilePick,
    reopenDraft,
    handleAddFiles,
    handleFileReject,
    reopenInvalidDraft,
    handleChangeCapture
  }
}
