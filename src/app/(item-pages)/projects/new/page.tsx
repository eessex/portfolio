import type { Metadata } from 'next'

import { siteIdentity } from '@/lib/projects/site-identity'
import { FormPageLayout } from '@/ui/form/form-page-layout'
import { EditProjectForm } from '@/ui/projects/edit-project-form'

const title = 'New Project'
export const metadata: Metadata = { title }

export default async function NewProjectPage() {
  const { kind } = await siteIdentity()

  return (
    <FormPageLayout title={title}>
      <EditProjectForm siteKind={kind} />
    </FormPageLayout>
  )
}
