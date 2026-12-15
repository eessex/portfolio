/** `aria-describedby` from the ids of rendered text; falsy ones skipped. */
export function describedBy(
  ...ids: Array<string | false | 0 | null | undefined>
): string | undefined {
  return ids.filter(Boolean).join(' ') || undefined
}
