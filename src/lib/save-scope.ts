import { AsyncLocalStorage } from 'node:async_hooks'

// lets work inside a save act on whether its writes were kept

type OutcomeHandler = (isCommitted: boolean) => Promise<void> | void

interface SaveScope {
  pending: Set<Promise<unknown>>
  handlers: OutcomeHandler[]
  isCommitted: boolean
}

const scopes = new AsyncLocalStorage<SaveScope>()

/** Settles only once nested saves have; a nested scope joins the outer. */
export async function withSaveScope<T>(
  run: () => Promise<T>,
  isSaved: (result: T) => boolean = () => true
): Promise<T> {
  const outer = scopes.getStore()
  if (outer) {
    const work = run()
    outer.pending.add(work)
    const done = () => outer.pending.delete(work)
    work.then(done, done)
    return work
  }

  const scope: SaveScope = {
    pending: new Set(),
    handlers: [],
    isCommitted: false
  }
  let isOk = false
  try {
    const result = await scopes.run(scope, run)
    isOk = isSaved(result)
    return result
  } finally {
    await settle(scope, isOk || scope.isCommitted)
  }
}

async function settle(scope: SaveScope, isCommitted: boolean) {
  while (scope.pending.size) {
    await Promise.allSettled([...scope.pending])
  }
  await Promise.all(
    scope.handlers.map(async (handler) => {
      try {
        await handler(isCommitted)
      } catch (err) {
        console.error('Error settling save:', err)
      }
    })
  )
}

/** Runs `handler` once the enclosing save scope settles. */
export function onSaveOutcome(handler: OutcomeHandler) {
  const scope = scopes.getStore()
  if (!scope) throw new Error('onSaveOutcome needs a save scope')
  scope.handlers.push(handler)
}

/** For a failed save whose writes were kept anyway. */
export function markSaveCommitted() {
  const scope = scopes.getStore()
  if (scope) scope.isCommitted = true
}
