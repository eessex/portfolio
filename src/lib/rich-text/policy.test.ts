import { isAllowedHref } from '@/lib/rich-text/policy'

describe('isAllowedHref', () => {
  it.each([
    'https://x',
    'HTTPS://x',
    'https://example.com/a?b=c#d',
    'mailto:a@b.co',
    'MAILTO:a@b.co',
    '/releases/x',
    '/'
  ])('allows %j', (url) => {
    expect(isAllowedHref(url)).toBe(true)
  })

  it.each([
    'http://x',
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    '//evil.com',
    '/\\evil.com',
    '/\t/evil.com',
    '/\n/evil.com',
    '#top',
    '?q=1',
    'example.com',
    'releases/x',
    'mailto:a@b.co%0Abcc:c@d.co',
    'mailto:a@b.co%0dbcc:c@d.co',
    'mailto:a@b.co\nbcc:c@d.co',
    ''
  ])('rejects %j', (url) => {
    expect(isAllowedHref(url)).toBe(false)
  })
})
