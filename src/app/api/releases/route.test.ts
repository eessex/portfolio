/** @jest-environment node */

jest.mock('@/lib/releases/cached', () => ({
  fetchReleases: jest.fn()
}))

import { GET } from '@/app/api/releases/route'
import { projectFixtureBand } from '@/lib/projects/fixtures'
import { publisherFixtureAlpha } from '@/lib/publishers/fixtures'
import { fetchReleases } from '@/lib/releases/cached'
import { apiRequest, mockSession } from '@/test/helpers'

const mockFetch = jest.mocked(fetchReleases)
const page = { releases: [], nextCursor: undefined, totalCount: 0 }

describe('GET /api/releases', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockFetch.mockResolvedValue(page as never)
  })

  it('passes isAuthed, projectId, cursor, query and publisherId in order', async () => {
    await GET(
      apiRequest('/api/releases', {
        cursor: 'c1',
        query: 'q',
        projectId: projectFixtureBand.id,
        publisherId: publisherFixtureAlpha.id
      })
    )

    expect(mockFetch).toHaveBeenCalledWith(
      true,
      projectFixtureBand.id,
      'c1',
      'q',
      publisherFixtureAlpha.id
    )
  })

  it.each(['projectId', 'publisherId'])(
    'rejects a malformed %s',
    async (name) => {
      const res = await GET(
        apiRequest('/api/releases', { [name]: 'nope' })
      )

      expect(res.status).toBe(400)
      expect(mockFetch).not.toHaveBeenCalled()
    }
  )

  it('passes missing params as undefined', async () => {
    await GET(apiRequest('/api/releases'))

    expect(mockFetch).toHaveBeenCalledWith(
      true,
      undefined,
      undefined,
      undefined,
      undefined
    )
  })

  it('passes empty params as undefined', async () => {
    await GET(
      apiRequest('/api/releases', {
        cursor: '',
        query: '',
        projectId: '',
        publisherId: ''
      })
    )

    expect(mockFetch).toHaveBeenCalledWith(
      true,
      undefined,
      undefined,
      undefined,
      undefined
    )
  })

  it('passes isAuthed: false without a session', async () => {
    mockSession(false)
    await GET(apiRequest('/api/releases'))

    expect(mockFetch).toHaveBeenCalledWith(
      false,
      undefined,
      undefined,
      undefined,
      undefined
    )
  })

  it('returns the page with a private, no-store header', async () => {
    const res = await GET(apiRequest('/api/releases'))

    expect(await res.json()).toEqual({ releases: [], totalCount: 0 })
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('wraps fetch errors', async () => {
    const cause = new Error('db down')
    mockFetch.mockRejectedValueOnce(cause)

    await expect(
      GET(apiRequest('/api/releases'))
    ).rejects.toMatchObject({
      message: 'Failed to fetch releases.',
      cause
    })
  })
})
