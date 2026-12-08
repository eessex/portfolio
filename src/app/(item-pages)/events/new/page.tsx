import type { Metadata } from 'next'

import { siteIdentity } from '@/lib/projects/site-identity'
import { EditEventForm } from '@/ui/events/edit-event-form'
import { FormPageLayout } from '@/ui/form/form-page-layout'

const title = 'New Event'
export const metadata: Metadata = { title }

export default async function NewEventPage() {
  const { kind } = await siteIdentity()

  return (
    <FormPageLayout title={title}>
      <EditEventForm siteKind={kind} />
    </FormPageLayout>
  )
}
