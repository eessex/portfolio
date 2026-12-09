import { NextResponse } from 'next/server'

import { isAuthed } from '@/lib/auth/guard'
import { fetchEvents } from '@/lib/events/cached'
import { uuid } from '@/lib/schemas/primitives'
import { formatAuthedApiResponseJSON } from '@/lib/util'

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const cursor = searchParams.get('cursor') || undefined
  const query = searchParams.get('query') || undefined
  const projectId = searchParams.get('projectId') || undefined
  if (projectId && !uuid.safeParse(projectId).success) {
    return NextResponse.json(
      { message: 'Invalid projectId.' },
      { status: 400 }
    )
  }

  try {
    const result = await fetchEvents(
      await isAuthed(),
      projectId,
      cursor,
      query
    )
    return formatAuthedApiResponseJSON(result)
  } catch (cause) {
    throw new Error('Failed to fetch events.', { cause })
  }
}
