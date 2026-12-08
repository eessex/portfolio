'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useEffectEvent, useState } from 'react'

import { Spinner } from '@/ui/spinner/spinner'

// how long to wait for a refresh to bring the saved item
export const SAVED_ITEM_TIMEOUT_MS = 10_000

type RebuildStatus = 'ready' | 'loading' | 'timedOut'

/**
 * Rebuilds a form when its kept route (`<Activity>`) is shown again
 * after a save. `version`: the item's `updatedAt ?? createdAt`.
 * `createdInPlace`, for a create made at its edit URL: where to go
 * instead, or `true` to wait there for the created item.
 */
export function useRebuildAfterSave(
  version?: Date | string,
  createdInPlace?: true | string
) {
  const router = useRouter()
  const versionKey = version
    ? String(new Date(version).getTime())
    : 'new'
  // the version a save was made over, until shown again
  const [savedOver, setSavedOver] = useState<string | null>(null)
  const [resetCount, setResetCount] = useState(0)
  // the pre-save version, while the props still carry it
  const [staleKey, setStaleKey] = useState<string | null>(null)
  const [isTimedOut, setIsTimedOut] = useState(false)
  const isStale = staleKey !== null && staleKey === versionKey

  function reloadSaved(key: string) {
    if (key === 'new' && typeof createdInPlace === 'string') {
      router.replace(createdInPlace)
    } else {
      router.refresh()
    }
  }

  const onShown = useEffectEvent(() => {
    if (savedOver === null) {
      // still waiting from an earlier show
      if (isStale) reloadSaved(staleKey)
      return
    }
    setSavedOver(null)
    setResetCount((count) => count + 1)
    // the saved item arrived before the route hid
    if (savedOver !== versionKey) return
    if (savedOver === 'new' && !createdInPlace) return
    setStaleKey(savedOver)
    setIsTimedOut(false)
    reloadSaved(savedOver)
  })

  // on mount and on each show, not on prop changes
  // eslint-disable-next-line react-hooks/set-state-in-effect -- an effect is React's only signal of a show
  useEffect(() => onShown(), [])

  useEffect(() => {
    if (!isStale || isTimedOut) return
    const timer = setTimeout(
      () => setIsTimedOut(true),
      SAVED_ITEM_TIMEOUT_MS
    )
    return () => clearTimeout(timer)
  }, [isStale, isTimedOut])

  const status: RebuildStatus = !isStale
    ? 'ready'
    : isTimedOut
      ? 'timedOut'
      : 'loading'

  return {
    // frozen after a save, so revalidated props can't remount it early
    formKey: `${resetCount}:${savedOver ?? versionKey}`,
    status,
    markSaved: () => setSavedOver(versionKey),
    retry: () => {
      setIsTimedOut(false)
      if (staleKey !== null) reloadSaved(staleKey)
    }
  }
}

/** Stands in for a form waiting on its saved item. */
export function SavedItemPending({
  status,
  onRetry
}: {
  status: Exclude<RebuildStatus, 'ready'>
  onRetry: () => void
}) {
  if (status === 'loading') {
    return <Spinner label='Loading saved changes' />
  }
  return (
    <div role='alert'>
      <p>Couldn&apos;t load the saved changes.</p>
      <button
        type='button'
        className='button-primary'
        onClick={onRetry}
      >
        Try again
      </button>
    </div>
  )
}
