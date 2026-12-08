'use client'

import { useRouter } from 'next/navigation'

import { type PagePath, pagePathSingulars } from '@/lib/schemas'
import type { FormResponse } from '@/lib/types'
import { Form } from '@/ui/form/form'
import styles from '@/ui/form/form.module.scss'
import {
  SavedItemPending,
  useRebuildAfterSave
} from '@/ui/form/rebuild-after-save'
import { DeleteItemButton } from '@/ui/items/delete-item-button'

/**
 * Edit form for a page item: saves, then opens the saved item's page.
 */
export function ItemEditForm<T extends { slug: string }>({
  action,
  children,
  deleteDescription,
  deleteItem,
  path,
  savedHref = (item) => `/${path}/${item.slug}`,
  version,
  createdInPlaceHref
}: {
  action: (formData: FormData) => Promise<FormResponse<T>>
  children: React.ReactNode
  /** What else deleting does, for its confirmation. */
  deleteDescription?: string
  /** Omit to hide the Delete button (e.g. a new item). */
  deleteItem?: () => Promise<FormResponse<unknown>>
  path: PagePath
  savedHref?: (item: T) => string
  /** The edited item's `updatedAt ?? createdAt`; omit for a new item. */
  version?: Date | string
  /** Where a create made at an edit URL goes when shown again. */
  createdInPlaceHref?: string
}) {
  const router = useRouter()
  const { formKey, status, markSaved, retry } = useRebuildAfterSave(
    version,
    createdInPlaceHref
  )

  async function handleSubmit(formData: FormData) {
    const res = await action(formData)
    if (res?.ok && res.res) {
      markSaved()
      router.push(savedHref(res.res))
    }
    return res
  }

  return (
    <>
      {status === 'ready' ? (
        <Form key={formKey} action={handleSubmit}>
          {children}
        </Form>
      ) : (
        <SavedItemPending status={status} onRetry={retry} />
      )}

      {deleteItem && (
        <div className={styles['delete-button-container']}>
          <DeleteItemButton
            deleteItem={deleteItem}
            description={deleteDescription}
            itemLabel={pagePathSingulars[path]}
            redirectTo={`/${path}`}
          />
        </div>
      )}
    </>
  )
}
