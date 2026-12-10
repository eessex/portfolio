import { type RefObject, useCallback, useEffect, useRef } from 'react'

import { focusFirstField } from '@/ui/form/first-field'

export type FocusTarget =
  | { kind: 'edit'; id: string }
  | { kind: 'create'; tempId: string }
  | { kind: 'combobox' }
  /** a change made for the user (an auto-created chip): focus stays put */
  | { kind: 'none' }

type UsePendingFocusOptions = {
  /** changes to this commit the change a request waits on */
  entries: readonly unknown[]
  getFieldset: (tempId: string) => HTMLFieldSetElement | undefined
  isMulti: boolean
  /** the picker's root, holding its combobox */
  rootRef: RefObject<HTMLElement | null>
}

/**
 * Where to move focus once the next `entries` change commits — the
 * control that triggered it (Save, Cancel, the search toggle) is
 * usually unmounted or hidden by that change — so keyboard and
 * screen-reader users aren't dropped on <body>.
 *
 * With nothing requested, a single-item picker emptying (1 → 0) means
 * its open form was abandoned or its chip removed: the control that
 * did it unmounted, so focus falls back to the reappearing search
 * input. Guarded on the transition so an initially-empty picker
 * doesn't grab focus on mount.
 *
 * Call it where its effect should run relative to the picker's other
 * effects: a request made by a later effect in the same commit is
 * resolved at the next one.
 */
export function usePendingFocus({
  entries,
  getFieldset,
  isMulti,
  rootRef
}: UsePendingFocusOptions) {
  const pendingFocus = useRef<FocusTarget | null>(null)
  // Edit buttons by `entryId`: a saved chip's (after Save) or an
  // existing row's (after Cancel).
  const editButtons = useRef(new Map<string, HTMLButtonElement>())
  // Entry count as of the last commit, to detect a single-item picker
  // emptying (1 → 0).
  const prevEntryCount = useRef(entries.length)

  const requestFocus = useCallback((target: FocusTarget) => {
    pendingFocus.current = target
  }, [])

  const setEditButtonRef = useCallback(
    (id: string, el: HTMLButtonElement | null) => {
      if (el) editButtons.current.set(id, el)
      else editButtons.current.delete(id)
    },
    []
  )

  useEffect(() => {
    const isPrevNonEmpty = prevEntryCount.current > 0
    prevEntryCount.current = entries.length
    const target = pendingFocus.current
    // set by a child's effect in this commit: mounts in the next
    if (target?.kind === 'create' && !getFieldset(target.tempId))
      return
    pendingFocus.current = null

    if (target?.kind === 'none') return
    if (target?.kind === 'edit') {
      editButtons.current.get(target.id)?.focus()
    } else if (target?.kind === 'create') {
      focusFirstField(getFieldset(target.tempId))
    } else if (
      target?.kind === 'combobox' ||
      (!isMulti && isPrevNonEmpty && entries.length === 0)
    ) {
      rootRef.current
        ?.querySelector<HTMLElement>('[role="combobox"]')
        ?.focus()
    }
  }, [entries, getFieldset, isMulti, rootRef])

  return { requestFocus, setEditButtonRef }
}
