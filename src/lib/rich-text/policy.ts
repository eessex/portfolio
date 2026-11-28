export const richTextElements = ['p', 'br', 'strong', 'em', 'a']

/** Shown under the description field. */
export const richTextHint =
  '**bold**, *italic*, [link](https://…). Other formatting shows as typed.'

// ASCII controls, whitespace and DEL: browsers strip tabs/newlines
// before parsing, so `/\t/evil.com` would become `//evil.com`
const CONTROL_OR_SPACE = /[\u0000- \u007f]/
// a single leading slash; `//host` and `/\host` are protocol-relative
const SITE_PATH = /^\/(?![/\\])/
const MAILTO = /^mailto:/i
const MAIL_HEADER_BREAK = /[\r\n]|%0a|%0d/i

export function isAllowedHref(url: string) {
  if (SITE_PATH.test(url)) return !CONTROL_OR_SPACE.test(url)
  if (MAILTO.test(url)) return !MAIL_HEADER_BREAK.test(url)
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}
