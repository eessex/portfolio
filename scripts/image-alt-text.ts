/**
 * Fills existing images' blank alt text through a reviewed CSV, once
 * per instance. New uploads get theirs on save (see ALT_TEXT_MODEL).
 *
 *   pnpm run image-alt-text export --out alt.csv
 *   (fill the alt column, by hand or in a Claude Code session)
 *   pnpm run image-alt-text apply alt.csv --dry-run
 *   pnpm run image-alt-text apply alt.csv
 *
 * Needs DATABASE_URL and the storage env in .env. Export lists every
 * non-SVG image whose alt is blank, with the URL to look at and the
 * context alt text may use. Apply writes only rows whose alt is still
 * blank, so it never replaces one an admin wrote meanwhile, and is
 * safe to re-run.
 *
 * It updates only Postgres, so cached pages keep the old alt text:
 * redeploy afterwards.
 */
import { readFile, writeFile } from 'node:fs/promises'

import {
  neon,
  type NeonQueryFunction
} from '@neondatabase/serverless'

import {
  ALT_TEXT_PROMPT,
  altTextImageUrl,
  cleanAltText
} from '@/lib/images/alt-text'
import { imageKey, publicUrl } from '@/lib/storage/keys'

import { parseCsv, toCsv } from './image-alt-text/csv'

const COLUMNS = [
  'id',
  'image_url',
  'title',
  'caption',
  'type',
  'used_on',
  'alt'
] as const

const USAGE = `Usage:
  pnpm run image-alt-text export --out <file.csv>
  pnpm run image-alt-text apply <file.csv> [--dry-run]`

type Sql = NeonQueryFunction<false, false>

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (!process.env.DATABASE_URL)
    throw new Error('Missing DATABASE_URL')
  const sql = neon(process.env.DATABASE_URL)

  if (command === 'export') {
    const outIndex = args.indexOf('--out')
    const out = outIndex >= 0 ? args[outIndex + 1] : undefined
    if (!out) throw new Error(USAGE)
    return exportCsv(sql, out)
  }
  if (command === 'apply' && args[0]) {
    return applyCsv(sql, args[0], args.includes('--dry-run'))
  }
  throw new Error(USAGE)
}

async function exportCsv(sql: Sql, out: string) {
  const rows = (await sql`
    SELECT
      i.id, i.url, i.format, i.variant_version, i.title, i.caption,
      i.type,
      ARRAY(
        SELECT title FROM projects AS p
        WHERE p.image_ids @> ARRAY[i.id] OR p.cover_image_id = i.id
        UNION ALL
        SELECT title FROM releases AS r
        WHERE r.image_ids @> ARRAY[i.id] OR r.cover_image_id = i.id
        UNION ALL
        SELECT title FROM events AS e
        WHERE e.image_ids @> ARRAY[i.id] OR e.cover_image_id = i.id
      ) AS used_on
    FROM images AS i
    WHERE (i.alt IS NULL OR btrim(i.alt) = '')
      AND i.format IS DISTINCT FROM 'svg'
    ORDER BY i.created_at
  `) as {
    id: string
    url: string
    format: string | null
    variant_version: number | null
    title: string | null
    caption: string | null
    type: string | null
    used_on: (string | null)[]
  }[]

  const csvRows = rows.map((row) => {
    // a row with a format is served from its key, like withPublicUrl
    const url = row.format
      ? publicUrl(imageKey(row.id, row.format))
      : row.url
    return {
      id: row.id,
      image_url: altTextImageUrl({
        url,
        format: row.format ?? undefined,
        variantVersion: row.variant_version ?? undefined
      }),
      title: row.title ?? '',
      caption: row.caption ?? '',
      type: row.type ?? '',
      used_on: row.used_on.filter(Boolean).join('; '),
      alt: ''
    }
  })
  await writeFile(out, toCsv(COLUMNS, csvRows))
  console.info(
    `Wrote ${csvRows.length} images with blank alt to ${out}`
  )
  console.info(`Fill the alt column following:\n\n${ALT_TEXT_PROMPT}`)
}

async function applyCsv(sql: Sql, file: string, isDryRun: boolean) {
  const rows = parseCsv(await readFile(file, 'utf8'))
  if (rows.length && !('id' in rows[0]! && 'alt' in rows[0]!)) {
    throw new Error(`${file} needs id and alt columns`)
  }

  const dryRunNote = isDryRun ? ' (dry run, nothing is written)' : ''
  console.info(
    `Applying ${rows.length} rows from ${file}${dryRunNote}`
  )
  let updated = 0
  let blank = 0
  let skipped = 0
  for (const row of rows) {
    const alt = cleanAltText(row.alt ?? '')
    if (!alt) {
      blank++
      continue
    }
    const result = isDryRun
      ? ((await sql`
          SELECT id FROM images
          WHERE id = ${row.id}::uuid
            AND (alt IS NULL OR btrim(alt) = '')
        `) as unknown[])
      : ((await sql`
          UPDATE images SET alt = ${alt}, updated_at = current_timestamp
          WHERE id = ${row.id}::uuid
            AND (alt IS NULL OR btrim(alt) = '')
          RETURNING id
        `) as unknown[])
    if (result.length) {
      updated++
      console.info(`  ${row.id}: ${alt}`)
    } else {
      skipped++
      console.info(`  ${row.id}: skipped (gone, or alt already set)`)
    }
  }

  const verb = isDryRun ? 'Would update' : 'Updated'
  console.info(
    `${verb} ${updated}; ${skipped} skipped; ${blank} left blank in the CSV`
  )
  if (updated && !isDryRun) {
    console.info(
      'Done. Redeploy so cached pages pick up the alt text.'
    )
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
