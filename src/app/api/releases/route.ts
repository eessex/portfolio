import { NextResponse } from 'next/server'

import { isAuthed } from '@/lib/auth/guard'
import { fetchReleases } from '@/lib/releases/cached'
import { uuid } from '@/lib/schemas/primitives'
import { formatAuthedApiResponseJSON } from '@/lib/util'

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const cursor = searchParams.get('cursor') || undefined
  const query = searchParams.get('query') || undefined
  const projectId = searchParams.get('projectId') || undefined
  const publisherId = searchParams.get('publisherId') || undefined
  for (const [name, id] of Object.entries({
    projectId,
    publisherId
  })) {
    if (id && !uuid.safeParse(id).success) {
      return NextResponse.json(
        { message: `Invalid ${name}.` },
        { status: 400 }
      )
    }
  }

  try {
    const result = await fetchReleases(
      await isAuthed(),
      projectId,
      cursor,
      query,
      publisherId
    )
    return formatAuthedApiResponseJSON(result)
  } catch (cause) {
    throw new Error('Failed to fetch releases.', { cause })
  }
}
