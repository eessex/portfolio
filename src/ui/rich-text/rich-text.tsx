import clsx from 'clsx'
import Markdown, { type Components } from 'react-markdown'

import {
  isAllowedHref,
  richTextElements
} from '@/lib/rich-text/policy'
import { remarkLimit } from '@/lib/rich-text/remark-limit'
import styles from '@/ui/rich-text/rich-text.module.scss'

const components: Components = {
  // a rejected URL arrives as '': keep the link text only
  a: ({ href, title, children }) =>
    href ? (
      <a
        href={href}
        title={title}
        rel={href.startsWith('/') ? undefined : 'noreferrer'}
      >
        {children}
      </a>
    ) : (
      <>{children}</>
    ),
  // the "\n" after a hard break already breaks the line under pre-line
  br: () => null
}

function urlTransform(url: string) {
  return isAllowedHref(url) ? url : ''
}

/**
 * A description's markdown subset (see `policy.ts`), rendered on the
 * server. Never produces an HTML string.
 */
export function RichText({
  text,
  className
}: {
  text: string
  className?: string
}) {
  return (
    <div className={clsx(styles['rich-text'], className)}>
      <Markdown
        allowedElements={richTextElements}
        components={components}
        remarkPlugins={[remarkLimit]}
        skipHtml
        urlTransform={urlTransform}
      >
        {text}
      </Markdown>
    </div>
  )
}
