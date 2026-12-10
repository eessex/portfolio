import { useCallback, useEffect, useEffectEvent, useRef } from 'react'

import type { EmbeddedItem, PageItemClient } from '@/lib/types'
import { focusFirstField } from '@/ui/form/first-field'
import {
  type Draft,
  entryId
} from '@/ui/item-picker/item-picker-entry'
import type { ItemPickerEntries } from '@/ui/item-picker/use-item-picker-entries'
import type { FocusTarget } from '@/ui/item-picker/use-pending-focus'

type UseAutoCreateOptions<
  TEmbeddedItem extends EmbeddedItem,
  TPage extends PageItemClient
> = {
  /**
   * Whether `autoCreateQuery` applies: a single, search-first picker
   * with `isCreatedFromQuery`.
   */
  isAutoCreateUsed: boolean
  /** Another field's text to create the item from while empty. */
  autoCreateQuery?: string
  picker: Pick<
    ItemPickerEntries<TEmbeddedItem, TPage>,
    'entries' | 'entryIndex' | 'saveDraft' | 'addNew' | 'removeEntry'
  >
  getFieldset: (tempId: string) => HTMLFieldSetElement | undefined
  /**
   * `usePendingFocus`'s: call that hook before this one, since its
   * effect must run first to keep a request made here for the next
   * commit (the "collapses straight to a chip" test fails otherwise)
   */
  requestFocus: (target: FocusTarget) => void
}

/**
 * Items created from text alone, collapsing straight to their chip:
 * a "Create “{query}”" result (`saveOnMount`), and a single picker's
 * `autoCreateQuery`, which creates the chip while the picker is empty
 * and then follows the text until the chip is reopened, edited or
 * removed (a removed one isn't recreated). Auto-created chips never
 * move focus, since the text comes from another field.
 */
export function useAutoCreate<
  TEmbeddedItem extends EmbeddedItem,
  TPage extends PageItemClient
>({
  isAutoCreateUsed,
  autoCreateQuery,
  picker: { entries, entryIndex, saveDraft, addNew, removeEntry },
  getFieldset,
  requestFocus
}: UseAutoCreateOptions<TEmbeddedItem, TPage>) {
  // A draft to save once its fieldset has mounted.
  const autoSaveId = useRef<string | null>(null)
  // The chip `autoCreateQuery` made (and the text it was made from),
  // while it may still follow; `isAutoCreateDismissed` once it's gone.
  const autoCreated = useRef<{
    tempId: string
    query: string
  } | null>(null)
  const isAutoCreateDismissed = useRef(false)

  /** Saves the new draft `tempId` to its chip once it has mounted. */
  const saveOnMount = useCallback((tempId: string) => {
    autoSaveId.current = tempId
  }, [])

  // saveDraft reads the fieldset, so it waits for the draft's commit
  useEffect(() => {
    const tempId = autoSaveId.current
    if (!tempId) return
    const entry = entries.find(
      (s): s is Draft<TEmbeddedItem, TPage> =>
        s.kind !== 'existing' && s.tempId === tempId
    )
    if (!entry) return
    autoSaveId.current = null
    const isAuto = autoCreated.current?.tempId === tempId
    if (saveDraft(entry, entryIndex(entry))) {
      requestFocus(
        isAuto
          ? { kind: 'none' }
          : { kind: 'edit', id: entryId(entry) }
      )
    } else if (isAuto) {
      // leave the editor open, without taking focus
      autoCreated.current = null
    } else {
      // invalid: leave the editor open on its first field
      focusFirstField(getFieldset(tempId))
    }
  }, [entries, entryIndex, getFieldset, saveDraft, requestFocus])

  // `autoCreateQuery`: create the chip while empty, then follow the text
  const syncAutoCreate = useEffectEvent((text: string) => {
    if (!isAutoCreateUsed || isAutoCreateDismissed.current) return

    function create(query: string) {
      const tempId = addNew(query)
      autoSaveId.current = tempId
      autoCreated.current = { tempId, query }
      requestFocus({ kind: 'none' })
    }

    const auto = autoCreated.current
    if (!auto) {
      if (entries.length) {
        // a saved or picked entry: removing it must stay removed
        isAutoCreateDismissed.current = true
      } else if (text) {
        create(text)
      }
      return
    }
    const entry = entries.find(
      (s) => s.kind === 'new' && s.tempId === auto.tempId
    )
    if (!entry || entry.kind !== 'new') {
      // removed, or replaced by a pick: never recreate
      autoCreated.current = null
      isAutoCreateDismissed.current = true
      return
    }
    // not saved yet: its auto-save is still landing
    if (!entry.summaryData) return
    if (!entry.isSaved || entry.isTouched) {
      // reopened or edited: the user's now
      autoCreated.current = null
      isAutoCreateDismissed.current = true
      return
    }
    if (text === auto.query) return
    if (text) {
      // a single picker's new entry replaces the old one
      create(text)
    } else {
      autoCreated.current = null
      requestFocus({ kind: 'none' })
      removeEntry(entry)
    }
  })
  useEffect(() => {
    syncAutoCreate((autoCreateQuery ?? '').trim())
  }, [autoCreateQuery, entries])

  return { saveOnMount }
}
