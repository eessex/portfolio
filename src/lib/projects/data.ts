import { sql } from '@/lib/db'
import { withEmbedCodeCoverImageUrls } from '@/lib/embed-codes/cover-image-url'
import { EmbedCodeTypes } from '@/lib/embed-codes/schemas/db'
import { runListFetch } from '@/lib/list-fetch'
import {
  projectClientSchema,
  type ProjectsOrderBy,
  type ProjectType,
  projectTypeSchema
} from '@/lib/projects/schemas'
import type {
  FetchProjectsResult,
  ProjectClient
} from '@/lib/projects/types'
import { PagePaths, pagePathSingulars } from '@/lib/schemas'
import type { PageItemResponseWithCursor } from '@/lib/types'
import {
  DEFAULT_PAGE_SIZE,
  formatDbResponseForClient
} from '@/lib/util'

const path = PagePaths.projects
const pathSingular = pagePathSingulars[path]

export type FetchProjectsOptions = {
  /**
   * Leave out the `is_default_project` project (rendered at `/about`),
   * e.g. for the `/projects` index. Pickers and static params keep it.
   */
  isDefaultExcluded?: boolean
  /** Only these project types, e.g. a label's roster (`/artists`) */
  types?: readonly ProjectType[]
  /**
   * Leave out these project types; untyped projects stay, e.g. a
   * label's `/about` carousel (everything but the roster)
   */
  excludedTypes?: readonly ProjectType[]
  /**
   * `date` (the default): ongoing first, then by start date, newest
   * first, with undated projects last in each group. `name`: by
   * title, case-insensitively.
   */
  orderBy?: ProjectsOrderBy
}

export async function fetchProjectsRaw(
  isAuthed: boolean = false,
  cursor?: string,
  query?: string,
  {
    isDefaultExcluded = false,
    types,
    excludedTypes,
    orderBy = 'date'
  }: FetchProjectsOptions = {}
): Promise<
  PageItemResponseWithCursor<ProjectClient, FetchProjectsResult>
> {
  // null when unfiltered
  const typeList = types?.length ? [...types] : null
  const excludedTypeList = excludedTypes?.length
    ? [...excludedTypes]
    : null
  const isByName = orderBy === 'name'

  return runListFetch({
    cursor,
    query,
    itemType: path,
    schema: projectClientSchema,
    cursorKey: isByName ? 'title' : 'startDate',
    cursorExtra: isByName
      ? undefined
      : (project) => ({
          hasEndDate: String(project.endDate != null),
          hasStartDate: String(project.startDate != null)
        }),
    transform: (projects) => ({ allProjects: projects }),
    count: (like) => sql`
      SELECT COUNT(*)::int AS count
      FROM projects AS p
      WHERE (${isAuthed} OR p.is_published = true)
      AND (NOT ${isDefaultExcluded} OR NOT p.is_default_project)
      AND (${typeList}::text[] IS NULL OR p.type = ANY(${typeList}::text[]))
      AND (${excludedTypeList}::text[] IS NULL OR p.type IS NULL OR NOT (p.type = ANY(${excludedTypeList}::text[])))
      AND (
        ${like}::text IS NULL
        OR p.title ILIKE ${like}
        OR p.short_description ILIKE ${like}
        OR searchable_markdown(p.description) ILIKE ${like}
        OR p.type ILIKE ${like}
      );
    `,
    list: ({ like, cursorName, cursorId, cursor: decodedCursor }) => {
      if (isByName) {
        return sql`
          SELECT
            p.*,
            build_cover_image_json(p.cover_image_id, p.image_ids) AS cover_image,
            has_embed_code_type(p.embed_code_ids, ${EmbedCodeTypes.video}) AS has_video,
            has_embed_code_type(p.embed_code_ids, ${EmbedCodeTypes.audio}) AS has_audio
          FROM projects AS p
          WHERE
            (${isAuthed} OR p.is_published = true)
            AND (NOT ${isDefaultExcluded} OR NOT p.is_default_project)
            AND (${typeList}::text[] IS NULL OR p.type = ANY(${typeList}::text[]))
            AND (${excludedTypeList}::text[] IS NULL OR p.type IS NULL OR NOT (p.type = ANY(${excludedTypeList}::text[])))
            AND (
              ${like}::text IS NULL
              OR p.title ILIKE ${like}
              OR p.short_description ILIKE ${like}
              OR searchable_markdown(p.description) ILIKE ${like}
              OR p.type ILIKE ${like}
            )
            -- the default project leads the first page, so later pages
            -- (after a cursor) skip it and continue by name
            AND (${cursorId}::uuid IS NULL
            OR (
              NOT p.is_default_project
              AND (
                LOWER(p.title) > LOWER(${cursorName})
                OR (
                  LOWER(p.title) = LOWER(${cursorName})
                  AND p.id > ${cursorId}::uuid
                )
              )
            )
          )
          ORDER BY
            p.is_default_project DESC,
            LOWER(p.title) ASC,
            p.id ASC
          LIMIT ${DEFAULT_PAGE_SIZE}
        ;`
      }

      const cursorStartDate = cursorName
      const cursorHasEndDate = decodedCursor?.hasEndDate ?? null
      // cursors from before undated projects were grouped were all
      // dated
      const cursorHasStartDate = decodedCursor
        ? (decodedCursor.hasStartDate ?? 'true')
        : null

      return sql`
        SELECT
          p.*,
          build_cover_image_json(p.cover_image_id, p.image_ids) AS cover_image,
          has_embed_code_type(p.embed_code_ids, ${EmbedCodeTypes.video}) AS has_video,
          has_embed_code_type(p.embed_code_ids, ${EmbedCodeTypes.audio}) AS has_audio
        FROM projects AS p
        WHERE
          (${isAuthed} OR p.is_published = true)
          AND (NOT ${isDefaultExcluded} OR NOT p.is_default_project)
          AND (${typeList}::text[] IS NULL OR p.type = ANY(${typeList}::text[]))
          AND (${excludedTypeList}::text[] IS NULL OR p.type IS NULL OR NOT (p.type = ANY(${excludedTypeList}::text[])))
          AND (
            ${like}::text IS NULL
            OR p.title ILIKE ${like}
            OR p.short_description ILIKE ${like}
            OR searchable_markdown(p.description) ILIKE ${like}
            OR p.type ILIKE ${like}
          )
          -- the default project leads the first page, so later pages
          -- (after a cursor) skip it. Rows sort by (ended, undated,
          -- start date DESC, id), compared group by group: 'false'
          -- sorts before 'true' as text, like the booleans themselves
          AND (${cursorHasEndDate}::text IS NULL
          OR (
            NOT p.is_default_project
            AND (
              (p.end_date IS NOT NULL)::text > ${cursorHasEndDate}::text
              OR (
                (p.end_date IS NOT NULL)::text = ${cursorHasEndDate}::text
                AND (p.start_date IS NULL)::text > (NOT ${cursorHasStartDate}::boolean)::text
              )
              OR (
                (p.end_date IS NOT NULL)::text = ${cursorHasEndDate}::text
                AND (p.start_date IS NULL)::text = (NOT ${cursorHasStartDate}::boolean)::text
                AND (
                  p.start_date < ${cursorStartDate}::timestamptz
                  OR (
                    (p.start_date = ${cursorStartDate}::timestamptz
                      OR p.start_date IS NULL)
                    AND p.id > ${cursorId}::uuid
                  )
                )
              )
            )
          )
        )
        ORDER BY
          p.is_default_project DESC,
          (p.end_date IS NOT NULL),
          (p.start_date IS NULL),
          p.start_date DESC,
          p.id ASC
        LIMIT ${DEFAULT_PAGE_SIZE}
      ;`
    }
  })
}

export async function fetchProjectById(
  id: string,
  isAuthed: boolean = false
) {
  try {
    const data = await sql`
      SELECT
        p.*,
        build_cover_image_json(p.cover_image_id, p.image_ids) AS cover_image,
        (
          SELECT COALESCE(
            jsonb_agg(
              build_embed_code_json(ec)
              ORDER BY array_position(p.embed_code_ids, ec.id)
            ),
            '[]'::jsonb
          )
          FROM embed_codes ec
          WHERE ec.id = ANY(p.embed_code_ids)
        ) AS embed_codes,
        (
          SELECT COALESCE(
            jsonb_agg(
              build_image_json(i)
              ORDER BY array_position(p.image_ids, i.id)
            ),
            '[]'::jsonb
          )
          FROM images i
          WHERE i.id = ANY(p.image_ids)
            AND i.id != resolve_cover_image_id(p.cover_image_id, p.image_ids)
        ) AS images,
        (
          SELECT COALESCE(
            jsonb_agg(
              build_link_json(l)
              ORDER BY array_position(p.link_ids, l.id)
            ),
            '[]'::jsonb
          )
          FROM links l
          WHERE l.id = ANY(p.link_ids)
        ) AS links,
        (
          SELECT build_publisher_json(pub)
          FROM publishers pub
          WHERE pub.id = p.publisher_id
        ) AS publisher
      FROM projects as p
      WHERE p.id = ${id}
        AND (${isAuthed} OR p.is_published = true)
      LIMIT 1
    ;`
    if (data.length === 0) {
      return undefined
    }
    return withEmbedCodeCoverImageUrls(
      formatDbResponseForClient(data[0], projectClientSchema)
    )
  } catch (cause) {
    throw new Error(`Failed to fetch ${pathSingular}: ${id}.`, {
      cause
    })
  }
}

/**
 * The project flagged `is_default_project` (rendered at `/about`), or
 * `undefined` when none exists yet. Looks up the id, then reuses
 * `fetchProjectById` for the full row.
 */
export async function fetchDefaultProject(isAuthed: boolean = false) {
  let rows
  try {
    rows = await sql`
      SELECT id FROM projects
      WHERE is_default_project
        AND (${isAuthed} OR is_published = true)
      LIMIT 1
    `
  } catch (cause) {
    throw new Error(`Failed to fetch default ${pathSingular}.`, {
      cause
    })
  }
  if (rows.length === 0) {
    return undefined
  }
  return fetchProjectById(rows[0].id, isAuthed)
}

/**
 * What `siteIdentity()` derives the site from, in one read: the
 * default project's type and publisher (published or not), and the
 * built-in publisher's id as the house publisher fallback.
 */
export async function fetchSiteIdentitySource(): Promise<{
  type?: ProjectType
  publisherId?: string
  builtInPublisherId?: string
  isDefaultProjectCreated: boolean
}> {
  let rows
  try {
    rows = await sql`
      SELECT
        p.type,
        p.publisher_id,
        p.id IS NOT NULL AS is_default_project_created,
        (
          SELECT id FROM publishers WHERE is_built_in LIMIT 1
        ) AS built_in_publisher_id
      FROM (SELECT 1) AS one
      LEFT JOIN projects AS p ON p.is_default_project
      LIMIT 1
    `
  } catch (cause) {
    throw new Error('Failed to fetch the site identity.', { cause })
  }
  const row = rows[0]
  const type = projectTypeSchema.safeParse(row?.type)
  return {
    type: type.success ? type.data : undefined,
    publisherId: row?.publisher_id ?? undefined,
    builtInPublisherId: row?.built_in_publisher_id ?? undefined,
    isDefaultProjectCreated: !!row?.is_default_project_created
  }
}
