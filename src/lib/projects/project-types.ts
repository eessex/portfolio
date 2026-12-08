// zod-free: the client nav loads this through routes.ts

export const projectTypes = [
  'band',
  'collaborative',
  'eventSeries',
  'radioShow',
  'recordLabel',
  'solo'
] as const
export type ProjectType = (typeof projectTypes)[number]
export const ProjectTypes = Object.fromEntries(
  projectTypes.map((v) => [v, v])
) as {
  [K in ProjectType]: K
}

/** The types that make a project an artist (a label's roster). */
export const artistProjectTypes = [
  ProjectTypes.band,
  ProjectTypes.solo,
  ProjectTypes.collaborative
] as const satisfies readonly ProjectType[]

export function isArtistProjectType(type?: ProjectType) {
  return (
    !!type &&
    (artistProjectTypes as readonly ProjectType[]).includes(type)
  )
}
