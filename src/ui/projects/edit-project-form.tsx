'use client'

import { useId, useState } from 'react'

import {
  deleteProject,
  editDefaultProject,
  editProject
} from '@/lib/projects/actions'
import {
  type ProjectType,
  ProjectTypes,
  projectTypes,
  projectTypeSchema
} from '@/lib/projects/schemas'
import {
  isProjectDateShown,
  type SiteKind,
  siteKindForType
} from '@/lib/projects/site-profile'
import type { Project, ProjectClient } from '@/lib/projects/types'
import { ABOUT_PATH, PagePaths } from '@/lib/schemas'
import {
  MAX_STRING_LENGTH_LONG,
  MAX_STRING_LENGTH_SHORT
} from '@/lib/schemas/primitives'
import { EmbedCodesPicker } from '@/ui/embed-codes/embed-codes-picker'
import { Checkbox } from '@/ui/form/checkbox'
import { FieldErrorList } from '@/ui/form/field-error-list'
import { useFormErrors } from '@/ui/form/form'
import styles from '@/ui/form/form.module.scss'
import { Input } from '@/ui/form/input'
import { InputLabel } from '@/ui/form/input-label'
import { ItemEditForm } from '@/ui/form/item-edit-form'
import { RichTextInput } from '@/ui/form/rich-text-input'
import { Select } from '@/ui/form/select'
import { toDateInputValue } from '@/ui/format/dates'
import { ImagesPicker } from '@/ui/images/images-picker'
import {
  LinksPicker,
  PressLinksPicker
} from '@/ui/links/links-picker'
import { ContactInfoFields } from '@/ui/projects/contact-info-fields'
import formStyles from '@/ui/projects/edit-project-form.module.scss'
import { PublisherPicker } from '@/ui/publishers/publisher-picker'
import { itemUrl } from '@/ui/routes'

const DATES_DESCRIPTION =
  'Project dates are used for sorting and to distinguish active and inactive projects.'

const DELETE_DESCRIPTION =
  'Its releases and events will move to your About page’s project. To only hide this project, unpublish it instead.'

function ProjectFormFields({
  project,
  isDefaultProject,
  siteKind
}: {
  project?: ProjectClient
  /** Notes that the default project's dates aren't shown on `/about`. */
  isDefaultProject?: boolean
  siteKind: SiteKind
}) {
  const errors = useFormErrors()
  const [type, setType] = useState<ProjectType | undefined>(
    project?.type
  )
  // the default label's publisher starts on its title
  const [title, setTitle] = useState(project?.title ?? '')
  // the default project's own type decides the site's kind
  const isDateShown = isProjectDateShown(
    type,
    isDefaultProject ? siteKindForType(type) : siteKind
  )
  const datesDescriptionId = useId()
  const datesDescription = isDefaultProject
    ? `${DATES_DESCRIPTION} These dates are not displayed to visitors.`
    : DATES_DESCRIPTION

  return (
    <>
      <Input
        attributes={{
          maxLength: MAX_STRING_LENGTH_SHORT,
          name: 'title',
          required: true
        }}
        defaultValue={project?.title}
        errors={errors?.title}
        label='Title'
        onChange={(e) => setTitle(e.target.value)}
      />
      <Select
        options={[...projectTypes]}
        errors={errors?.type}
        label='Project type'
        placeholder='Select a type'
        value={project?.type}
        onChange={(value) => {
          const parsed = projectTypeSchema.safeParse(value)
          setType(parsed.success ? parsed.data : undefined)
        }}
        attributes={{ name: 'type', required: true }}
      />
      {type === ProjectTypes.recordLabel && (
        <div>
          <PublisherPicker
            label='Publisher'
            description='The details of publisher this label releases as.'
            // the site's own label releases under its own name
            autoCreateName={isDefaultProject ? title : undefined}
            isUrlHidden
            publisher={project?.publisher}
          />
          <FieldErrorList errors={errors?.publisherId} />
        </div>
      )}
      {/* stays mounted so typed dates survive a type change */}
      <fieldset
        aria-describedby={datesDescriptionId}
        className={formStyles['dates']}
        disabled={!isDateShown}
        hidden={!isDateShown}
      >
        <InputLabel
          as='legend'
          label='Active dates'
          isRequired
          description={datesDescription}
          descriptionId={datesDescriptionId}
        />
        <div className={styles['input-group']}>
          <Input
            attributes={{
              name: 'startDate',
              type: 'date',
              required: true
            }}
            defaultValue={toDateInputValue(project?.startDate)}
            errors={errors?.startDate}
            label='Start date'
          />
          <Input
            attributes={{ name: 'endDate', type: 'date' }}
            defaultValue={toDateInputValue(project?.endDate)}
            errors={errors?.endDate}
            label='End date'
          />
        </div>
      </fieldset>
      <RichTextInput
        attributes={{
          maxLength: MAX_STRING_LENGTH_LONG,
          name: 'description',
          required: true
        }}
        defaultValue={project?.description}
        errors={errors?.description}
        label='Description'
      />
      <ImagesPicker
        coverImage={project?.coverImage}
        images={project?.images}
      />
      <EmbedCodesPicker embedCodes={project?.embedCodes} />
      <ContactInfoFields contactInfo={project?.contactInfo} />
      <PressLinksPicker links={project?.links} />
      <LinksPicker links={project?.links} />
      <Checkbox
        attributes={{ name: 'isPublished' }}
        isDefaultChecked={!!project?.isPublished}
        label='Published'
      />
    </>
  )
}

export function EditProjectForm({
  project,
  isDefaultProject = false,
  isHandedOffOnDelete = false,
  nextHref,
  siteKind = 'music'
}: {
  project?: ProjectClient
  /** A default project exists to take a deleted project's items. */
  isHandedOffOnDelete?: boolean
  /**
   * The default project, edited from `/about/edit`: saves through
   * `editDefaultProject` (which creates it when `project` is absent),
   * returns to `/about`, and can't be deleted.
   */
  isDefaultProject?: boolean
  /**
   * Where a save goes instead of the saved item's page (first-run
   * setup's next step).
   */
  nextHref?: string
  /** A label's roster artists have no dates, and save to `/artists`. */
  siteKind?: SiteKind
}) {
  const save = isDefaultProject ? editDefaultProject : editProject
  const isDeletable =
    project && !isDefaultProject && !project.isDefaultProject

  return (
    <ItemEditForm
      version={project?.updatedAt ?? project?.createdAt}
      path={PagePaths.projects}
      action={(formData) => save(formData, project?.id)}
      savedHref={savedHref(isDefaultProject, siteKind, nextHref)}
      createdInPlaceHref={
        isDefaultProject ? `/${ABOUT_PATH}` : undefined
      }
      deleteDescription={
        isHandedOffOnDelete ? DELETE_DESCRIPTION : undefined
      }
      deleteItem={
        isDeletable ? () => deleteProject(project) : undefined
      }
    >
      <ProjectFormFields
        project={project}
        isDefaultProject={isDefaultProject}
        siteKind={siteKind}
      />
    </ItemEditForm>
  )
}

function savedHref(
  isDefaultProject: boolean,
  siteKind: SiteKind,
  nextHref?: string
) {
  if (nextHref) return () => nextHref
  if (isDefaultProject) return () => `/${ABOUT_PATH}`
  return (saved: Project) => itemUrl(saved, siteKind)
}
