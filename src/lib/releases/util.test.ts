import {
  releaseFixtureAlbum,
  releaseFixtureSingle
} from '@/lib/releases/fixtures'
import { sortReleasesByCategory } from '@/lib/releases/util'

const releases = [releaseFixtureAlbum, releaseFixtureSingle]

describe('sortReleasesByCategory', () => {
  it('groups by type', () => {
    const result = sortReleasesByCategory(releases, false)

    expect(result.albums).toEqual([releaseFixtureAlbum])
    expect(result.singlesAndCompilations).toEqual([
      releaseFixtureSingle
    ])
    expect(result.releases).toEqual([])
  })

  it('keeps a single group in order', () => {
    const result = sortReleasesByCategory(releases, true)

    expect(result.releases).toEqual(releases)
    expect(result.albums).toEqual([])
  })
})
