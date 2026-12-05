import { useEffect, useState } from 'react'

/** An object URL for `file`, made afresh when a kept route is shown. */
export function useObjectUrl(file?: Blob | null): string | undefined {
  const [current, setCurrent] = useState<{
    file: Blob
    url: string
  } | null>(null)

  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL only exists once this effect runs
    setCurrent({ file, url })
    return () => URL.revokeObjectURL(url)
  }, [file])

  return file && current?.file === file ? current.url : undefined
}
