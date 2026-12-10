/** Controls a user fills in: hidden (bookkeeping) inputs excluded. */
export const FIELD_SELECTOR =
  'input:not([type="hidden"]), select, textarea'

/** The first control a user fills in within `container`, if any. */
export function firstField(
  container: ParentNode | null | undefined
): HTMLElement | null {
  return container?.querySelector<HTMLElement>(FIELD_SELECTOR) ?? null
}

/** Focuses the first control a user fills in within `container`. */
export function focusFirstField(
  container: ParentNode | null | undefined
) {
  firstField(container)?.focus()
}
