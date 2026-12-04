/**
 * Server-only, deliberately not a `'use server'` module: its exports
 * would otherwise be public server actions.
 */
import { revalidateTag } from 'next/cache'
import { after } from 'next/server'

import { sql } from '@/lib/db'
import {
  IMAGE_CACHE_TAGS,
  VARIANT_VERSION,
  VARIANT_WIDTHS
} from '@/lib/images/util'
import { generateImageVariants } from '@/lib/images/variants'
import { storageAdapter } from '@/lib/storage'
import { imageKey, imageVariantKey } from '@/lib/storage/keys'

// one decode at a time per instance, across requests
let queue: Promise<void> = Promise.resolve()
// queued or running, so a repeat save doesn't redo the work
const queuedIds = new Set<string>()

// longer, it's dropped for a later save to retry, so a request's
// after() never runs long on another request's refresh
export const MAX_REFRESH_WAIT_MS = 60_000

/** Refreshes older variants after the response, off the save's path. */
export function scheduleVariantRefresh(image: {
  id: string
  format: string
}) {
  if (queuedIds.has(image.id)) return
  // throws outside a request, before the id is held
  after(() => enqueueRefresh(image))
  queuedIds.add(image.id)
}

function enqueueRefresh(image: { id: string; format: string }) {
  const queuedAt = Date.now()
  const run = queue.then(async () => {
    try {
      if (Date.now() - queuedAt > MAX_REFRESH_WAIT_MS) {
        console.warn(
          'Image variant refresh waited too long:',
          image.id
        )
        return
      }
      await refreshImageVariants(image)
    } finally {
      queuedIds.delete(image.id)
    }
  })
  queue = run.catch(() => {})
  return run
}

/** Rewrites the variants at the current version; errors are logged. */
export async function refreshImageVariants(image: {
  id: string
  format: string
}) {
  const key = imageKey(image.id, image.format)
  try {
    const storage = storageAdapter()
    const bytes = await storage.read(key)
    if (!bytes) throw new Error('Original not found')
    const variants = await generateImageVariants(image.id, bytes)
    // never downgrade a row a newer release already refreshed
    const rows = await sql`
      UPDATE images
      SET
        blur_data_url = ${variants.blurDataUrl},
        variant_version = ${variants.variantVersion},
        -- together, as the backfill does: imageAspect() trusts them now
        width = ${variants.width},
        height = ${variants.height},
        aspect = ${variants.width / variants.height}
      WHERE id = ${image.id}
        AND COALESCE(variant_version, 0) <= ${variants.variantVersion}
      RETURNING id
    `
    if (rows.length > 0) {
      // expire 0: a pruned old file must never be served stale
      for (const tag of IMAGE_CACHE_TAGS) {
        revalidateTag(tag, { expire: 0 })
      }
      return
    }
    const [row] = await sql`
      SELECT id FROM images WHERE id = ${image.id}
    `
    // deleted meanwhile: its delete may have missed these
    if (!row) {
      await Promise.all(
        VARIANT_WIDTHS.map((width) =>
          storage.delete(
            imageVariantKey(image.id, width, VARIANT_VERSION)
          )
        )
      )
    }
  } catch (err) {
    console.error('Error refreshing image variants:', key, err)
  }
}
