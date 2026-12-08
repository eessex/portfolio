import {
  act,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { previewEmbedCodeMetadata } from '@/lib/embed-codes/preview-metadata'
import { imageFixture } from '@/lib/images/fixtures'
import {
  editDefaultProject,
  editProject
} from '@/lib/projects/actions'
import { projectFixtureBand } from '@/lib/projects/fixtures'
import { publisherFixtureAlpha } from '@/lib/publishers/fixtures'
import { embedCodeYoutubeFixture } from '@/ui/embed-codes/fixtures'
import { EditProjectForm } from '@/ui/projects/edit-project-form'
import { ToastProvider } from '@/ui/toast/toast-context'

const pushMock = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock })
}))

jest.mock('@/lib/projects/actions', () => ({
  editProject: jest.fn(),
  editDefaultProject: jest.fn(),
  deleteProject: jest.fn()
}))
const mockEditProject = jest.mocked(editProject)
const mockEditDefaultProject = jest.mocked(editDefaultProject)

jest.mock('@/lib/embed-codes/preview-metadata', () => ({
  previewEmbedCodeMetadata: jest.fn()
}))
const mockPreviewMetadata = jest.mocked(previewEmbedCodeMetadata)

jest.mock('@/lib/db', () => ({ sql: jest.fn() }))

// A `previewEmbedCodeMetadata` result whose resolution is flushed inside
// act, for deterministic assertions on the collapsed chip.
function deferPreviewMetadata() {
  let resolve!: (meta: {
    title?: string
    thumbnailUrl?: string
  }) => void
  mockPreviewMetadata.mockReturnValueOnce(
    new Promise((r) => {
      resolve = r
    })
  )
  return async (meta: { title?: string; thumbnailUrl?: string }) => {
    await act(async () => {
      resolve(meta)
    })
  }
}

// same as above, but *rejected*
function deferPreviewMetadataFailure() {
  let reject!: (err: unknown) => void
  mockPreviewMetadata.mockReturnValueOnce(
    new Promise((_resolve, r) => {
      reject = r
    })
  )
  return async () => {
    await act(async () => {
      reject(new Error('oEmbed failed'))
    })
  }
}

const titleText = 'Title'
const typeText = 'Project type'
const startDateRegex = /start date/i
const endDateRegex = /end date/i
const descriptionRegex = /^description\b/i
const publishedRegex = /published/i
const saveButtonText = 'Save'

function renderComponent(props = {}) {
  return render(
    <ToastProvider>
      <EditProjectForm {...props} />
    </ToastProvider>
  )
}

function submitButton() {
  return screen
    .getAllByRole('button', { name: saveButtonText })
    .find((button) => button.getAttribute('type') === 'submit')!
}

describe('EditProjectForm', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockPreviewMetadata.mockResolvedValue({})
  })

  describe('initial render', () => {
    it('renders title, description, type, dates, published, and images fields', () => {
      renderComponent()

      expect(screen.getByLabelText(titleText)).toBeInTheDocument()
      expect(
        screen.getByLabelText(descriptionRegex)
      ).toBeInTheDocument()
      expect(screen.getByLabelText(typeText)).toBeInTheDocument()
      expect(
        screen.getByLabelText(startDateRegex)
      ).toBeInTheDocument()
      expect(screen.getByLabelText(endDateRegex)).toBeInTheDocument()
      expect(
        screen.getByLabelText(publishedRegex)
      ).toBeInTheDocument()
      expect(screen.getByText(/^images/i)).toBeInTheDocument()
    })

    it('shows the publisher picker only for a record label', async () => {
      renderComponent({ project: projectFixtureBand })
      expect(
        screen.queryByText(
          'The details of publisher this label releases as.'
        )
      ).not.toBeInTheDocument()

      await userEvent.selectOptions(
        screen.getByLabelText(typeText),
        'recordLabel'
      )
      expect(
        screen.getByText(
          'The details of publisher this label releases as.'
        )
      ).toBeInTheDocument()

      await userEvent.selectOptions(
        screen.getByLabelText(typeText),
        'band'
      )
      expect(
        screen.queryByText(
          'The details of publisher this label releases as.'
        )
      ).not.toBeInTheDocument()
    })

    describe('dates on a label site', () => {
      it('hides them for roster types, following the selected type', async () => {
        renderComponent({
          project: projectFixtureBand,
          siteKind: 'label'
        })
        // disabled, so a save leaves the stored dates alone
        expect(screen.getByLabelText(startDateRegex)).toBeDisabled()
        expect(screen.getByLabelText(endDateRegex)).toBeDisabled()
        expect(
          screen.getByLabelText(startDateRegex)
        ).not.toBeVisible()

        await userEvent.selectOptions(
          screen.getByLabelText(typeText),
          'radioShow'
        )
        expect(screen.getByLabelText(startDateRegex)).toBeVisible()
        expect(screen.getByLabelText(startDateRegex)).toBeRequired()
        expect(screen.getByLabelText(startDateRegex)).toBeEnabled()

        await userEvent.selectOptions(
          screen.getByLabelText(typeText),
          'solo'
        )
        expect(screen.getByLabelText(startDateRegex)).toBeDisabled()
      })

      it('keeps typed dates through a type change and back', async () => {
        renderComponent({ siteKind: 'label' })
        await userEvent.selectOptions(
          screen.getByLabelText(typeText),
          'eventSeries'
        )
        fireEvent.change(screen.getByLabelText(startDateRegex), {
          target: { value: '2020-01-02' }
        })

        await userEvent.selectOptions(
          screen.getByLabelText(typeText),
          'band'
        )
        await userEvent.selectOptions(
          screen.getByLabelText(typeText),
          'eventSeries'
        )

        expect(screen.getByLabelText(startDateRegex)).toHaveValue(
          '2020-01-02'
        )
      })

      it('keeps them for the default project, whose type sets the kind', async () => {
        renderComponent({ isDefaultProject: true, siteKind: 'label' })

        await userEvent.selectOptions(
          screen.getByLabelText(typeText),
          'band'
        )
        expect(screen.getByLabelText(startDateRegex)).toBeRequired()
      })
    })

    it('opens a saved roster artist at /artists', async () => {
      mockEditProject.mockResolvedValueOnce({
        ok: true,
        res: projectFixtureBand
      } as Awaited<ReturnType<typeof editProject>>)
      renderComponent({
        project: projectFixtureBand,
        siteKind: 'label'
      })

      fireEvent.submit(submitButton().closest('form')!)

      await waitFor(() =>
        expect(pushMock).toHaveBeenCalledWith(
          `/artists/${projectFixtureBand.slug}`
        )
      )
    })

    it('promises no hand-off without a default project', async () => {
      renderComponent({ project: projectFixtureBand })

      await userEvent.click(
        screen.getByRole('button', { name: 'Delete project' })
      )

      expect(screen.getByRole('dialog')).not.toHaveTextContent(
        /will move/
      )
    })

    it('says where a deleted project’s releases go', async () => {
      renderComponent({
        project: projectFixtureBand,
        isHandedOffOnDelete: true
      })

      await userEvent.click(
        screen.getByRole('button', { name: 'Delete project' })
      )

      expect(screen.getByRole('dialog')).toHaveTextContent(
        /releases and events will move.*unpublish it instead/
      )
    })

    describe('default label’s publisher', () => {
      async function setUpLabel(title: string) {
        renderComponent({ isDefaultProject: true })
        const titleInput = screen.getByLabelText(titleText)
        await userEvent.type(titleInput, title)
        await userEvent.selectOptions(
          screen.getByLabelText(typeText),
          'recordLabel'
        )
        return titleInput
      }

      function publisherNameInput() {
        return document.querySelector<HTMLInputElement>(
          'input[name="publisher.name"]'
        )
      }

      it('starts on a new publisher named after the label, as a chip', async () => {
        await setUpLabel('Soap')

        expect(publisherNameInput()).toHaveValue('Soap')
        expect(
          screen.getByRole('button', { name: /remove publisher/i })
        ).toBeInTheDocument()
        expect(
          screen.queryByRole('combobox', { name: /publisher/i })
        ).not.toBeInTheDocument()
      })

      it('follows the title without taking focus', async () => {
        const titleInput = await setUpLabel('Soap')

        await userEvent.type(titleInput, ' Library')

        expect(publisherNameInput()).toHaveValue('Soap Library')
        expect(titleInput).toHaveFocus()
      })

      it('doesn’t come back once removed', async () => {
        const titleInput = await setUpLabel('Soap')

        await userEvent.click(
          screen.getByRole('button', { name: /remove publisher/i })
        )
        await userEvent.type(titleInput, ' Library')

        expect(publisherNameInput()).toBeNull()
        expect(
          screen.getByRole('combobox', { name: /publisher/i })
        ).toHaveValue('')
      })

      it('isn’t recreated after removing its saved publisher', async () => {
        renderComponent({
          isDefaultProject: true,
          project: {
            ...projectFixtureBand,
            type: 'recordLabel',
            publisherId: publisherFixtureAlpha.id,
            publisher: publisherFixtureAlpha
          }
        })

        await userEvent.click(
          screen.getByRole('button', { name: /remove publisher/i })
        )

        expect(publisherNameInput()).toBeNull()
        expect(
          document.querySelector('input[name="publisherId"]')
        ).toHaveValue('')
        expect(
          screen.getByRole('combobox', { name: /publisher/i })
        ).toHaveValue('')
      })

      it('isn’t created for another label project', async () => {
        renderComponent()
        await userEvent.type(screen.getByLabelText(titleText), 'Soap')
        await userEvent.selectOptions(
          screen.getByLabelText(typeText),
          'recordLabel'
        )

        expect(publisherNameInput()).toBeNull()
      })
    })

    it('starts the publisher picker on the project’s publisher', () => {
      renderComponent({
        project: {
          ...projectFixtureBand,
          type: 'recordLabel',
          publisherId: publisherFixtureAlpha.id,
          publisher: publisherFixtureAlpha
        }
      })

      expect(
        screen.getByText(publisherFixtureAlpha.name)
      ).toBeInTheDocument()
      expect(
        document.querySelector('input[name="publisherId"]')
      ).toHaveValue(publisherFixtureAlpha.id)
    })

    it('groups the dates under "Active dates" with a description', () => {
      renderComponent()

      const group = screen.getByRole('group', {
        name: 'Active dates'
      })
      expect(group).toHaveAccessibleDescription(
        'Project dates are used for sorting and to distinguish active and inactive projects.'
      )
      expect(group).toContainElement(
        screen.getByLabelText(startDateRegex)
      )
      expect(group).toContainElement(
        screen.getByLabelText(endDateRegex)
      )
    })

    it('notes the default project dates are not displayed', () => {
      renderComponent({ isDefaultProject: true })

      expect(
        screen.getByRole('group', { name: 'Active dates' })
      ).toHaveAccessibleDescription(
        'Project dates are used for sorting and to distinguish active and inactive projects. These dates are not displayed to visitors.'
      )
    })

    it('puts the description before the images', () => {
      renderComponent()

      const description = screen.getByLabelText(descriptionRegex)
      const images = screen.getByText(/^images/i)
      expect(
        description.compareDocumentPosition(images) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    })
  })

  describe('images field', () => {
    it('seeds with the cover image first, then the gallery images in order', () => {
      renderComponent({
        project: {
          ...projectFixtureBand,
          coverImage: {
            ...imageFixture,
            id: 'cover-image',
            title: 'Cover'
          },
          images: [
            { ...imageFixture, id: 'image-1', title: 'First image' },
            { ...imageFixture, id: 'image-2', title: 'Second image' }
          ]
        }
      })

      expect(screen.getByText('Cover')).toBeInTheDocument()
      expect(screen.getByText('First image')).toBeInTheDocument()
      expect(screen.getByText('Second image')).toBeInTheDocument()
      expect(screen.getByDisplayValue('cover-image')).toHaveAttribute(
        'name',
        'images[1].id'
      )
      expect(screen.getByDisplayValue('image-1')).toHaveAttribute(
        'name',
        'images[2].id'
      )
      expect(screen.getByDisplayValue('image-2')).toHaveAttribute(
        'name',
        'images[3].id'
      )
    })

    it('renders the create-new image fields inline without submitting', () => {
      renderComponent()

      expect(
        screen.getByLabelText(/upload new image/i)
      ).toBeInTheDocument()
      expect(mockEditProject).not.toHaveBeenCalled()
    })
  })

  describe('embed codes field', () => {
    const resolvedMeta = {
      title: 'Resolved embed title',
      thumbnailUrl: 'https://img.youtube.com/vi/abc/hqdefault.jpg'
    }

    it('collapses a new embed into a rich chip with the resolved title and thumbnail', async () => {
      const resolvePreview = deferPreviewMetadata()
      renderComponent()

      fireEvent.change(screen.getByLabelText(/iframe code/i), {
        target: { value: embedCodeYoutubeFixture }
      })
      await resolvePreview(resolvedMeta)

      // Content type is required before the slot can collapse.
      fireEvent.change(screen.getByLabelText('Content type'), {
        target: { value: 'officialMusicVideo' }
      })
      fireEvent.click(
        screen.getByRole('button', { name: 'Save embed code' })
      )

      expect(
        screen.getByText('Resolved embed title')
      ).toBeInTheDocument()
      expect(
        screen.getByRole('img', { name: 'Resolved embed title' })
      ).toHaveAttribute('src', resolvedMeta.thumbnailUrl)
      expect(mockEditProject).not.toHaveBeenCalled()
    })

    it('disables Save while the preview resolves, then re-enables it', async () => {
      const resolvePreview = deferPreviewMetadata()
      renderComponent()

      fireEvent.change(screen.getByLabelText(/iframe code/i), {
        target: { value: embedCodeYoutubeFixture }
      })

      expect(screen.getByText('Loading preview…')).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Save embed code' })
      ).toBeDisabled()

      await resolvePreview(resolvedMeta)

      expect(
        screen.queryByText('Loading preview…')
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Save embed code' })
      ).toBeEnabled()
    })

    it('re-enables Save when the preview resolution fails', async () => {
      const failPreview = deferPreviewMetadataFailure()
      renderComponent()

      fireEvent.change(screen.getByLabelText(/iframe code/i), {
        target: { value: embedCodeYoutubeFixture }
      })
      expect(
        screen.getByRole('button', { name: 'Save embed code' })
      ).toBeDisabled()

      await failPreview()

      expect(
        screen.getByRole('button', { name: 'Save embed code' })
      ).toBeEnabled()
    })
  })

  describe('default values', () => {
    it('sets defaultValue for each input from the project prop', () => {
      renderComponent({ project: projectFixtureBand })

      expect(screen.getByLabelText(titleText)).toHaveValue('Band 1')
      // expect(screen.getByLabelText(/short description/i)).toHaveValue(
      //   'A test band for SEO metadata.'
      // )
      expect(screen.getByLabelText(startDateRegex)).toHaveValue(
        '2025-01-01'
      )
    })

    it('handles no project (create mode) without errors', () => {
      renderComponent()

      expect(screen.getByLabelText(titleText)).toHaveValue('')
      expect(screen.getByLabelText(publishedRegex)).not.toBeChecked()
    })
  })

  describe('published field', () => {
    it('toggles when clicked', async () => {
      const user = userEvent.setup()
      renderComponent()

      const publishedCheckbox = screen.getByLabelText(publishedRegex)
      expect(publishedCheckbox).not.toBeChecked()

      await user.click(publishedCheckbox)
      expect(publishedCheckbox).toBeChecked()

      await user.click(publishedCheckbox)
      expect(publishedCheckbox).not.toBeChecked()
    })
  })

  describe('error display', () => {
    it('handles errors passed via editProject validation failure', async () => {
      mockEditProject.mockResolvedValue({
        ok: false,
        errors: { title: ['Title is required'] },
        message: 'Failed to validate project.'
      })
      renderComponent()

      fireEvent.change(screen.getByLabelText(titleText), {
        target: { value: 'Changed' }
      })
      fireEvent.change(screen.getByLabelText(typeText), {
        target: { value: 'band' }
      })
      fireEvent.change(screen.getByLabelText(startDateRegex), {
        target: { value: '2025-01-01' }
      })
      fireEvent.change(screen.getByLabelText(descriptionRegex), {
        target: { value: 'A test description.' }
      })
      fireEvent.click(submitButton())

      expect(
        await screen.findByText(/title is required/i)
      ).toBeInTheDocument()
    })
  })

  describe('submit', () => {
    it('redirects to the project page on successful save', async () => {
      mockEditProject.mockResolvedValue({
        ok: true,
        res: projectFixtureBand
      })
      renderComponent({ project: projectFixtureBand })

      fireEvent.change(screen.getByLabelText(titleText), {
        target: { value: 'Changed title' }
      })
      fireEvent.change(screen.getByLabelText(descriptionRegex), {
        target: { value: 'A test description.' }
      })
      fireEvent.click(submitButton())

      await waitFor(() =>
        expect(pushMock).toHaveBeenCalledWith(
          `/projects/${projectFixtureBand.slug}`
        )
      )
    })

    it('does not redirect when the save fails', async () => {
      mockEditProject.mockResolvedValue({
        ok: false,
        message: 'Failed to save project: connection refused.'
      })
      renderComponent({ project: projectFixtureBand })

      fireEvent.change(screen.getByLabelText(titleText), {
        target: { value: 'Changed title' }
      })
      fireEvent.change(screen.getByLabelText(descriptionRegex), {
        target: { value: 'A test description.' }
      })
      fireEvent.click(submitButton())

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Failed to save project: connection refused.'
      )
      expect(pushMock).not.toHaveBeenCalled()
    })
  })

  describe('default project', () => {
    const defaultProject = {
      ...projectFixtureBand,
      isDefaultProject: true
    }

    function fillAndSubmit() {
      fireEvent.change(screen.getByLabelText(titleText), {
        target: { value: 'About me' }
      })
      fireEvent.change(screen.getByLabelText(descriptionRegex), {
        target: { value: 'A test description.' }
      })
      fireEvent.click(submitButton())
    }

    it('saves through editDefaultProject and returns to /about', async () => {
      mockEditDefaultProject.mockResolvedValue({
        ok: true,
        res: defaultProject
      })
      renderComponent({
        project: defaultProject,
        isDefaultProject: true
      })

      fillAndSubmit()

      await waitFor(() =>
        expect(pushMock).toHaveBeenCalledWith('/about')
      )
      expect(mockEditDefaultProject).toHaveBeenCalledWith(
        expect.any(FormData),
        defaultProject.id
      )
      expect(mockEditProject).not.toHaveBeenCalled()
    })

    it('creates the default project when there is none yet', async () => {
      mockEditDefaultProject.mockResolvedValue({
        ok: true,
        res: defaultProject
      })
      renderComponent({ isDefaultProject: true })

      fireEvent.change(screen.getByLabelText(typeText), {
        target: { value: 'solo' }
      })
      fireEvent.change(screen.getByLabelText(startDateRegex), {
        target: { value: '2014-04-02' }
      })
      fillAndSubmit()

      await waitFor(() =>
        expect(mockEditDefaultProject).toHaveBeenCalledWith(
          expect.any(FormData),
          undefined
        )
      )
    })

    it('has its own title field', () => {
      renderComponent({
        project: defaultProject,
        isDefaultProject: true
      })

      expect(screen.getByLabelText(titleText)).toHaveValue(
        defaultProject.title
      )
    })

    it('goes on to nextHref after saving, during setup', async () => {
      mockEditDefaultProject.mockResolvedValue({
        ok: true,
        res: defaultProject
      })
      renderComponent({
        project: defaultProject,
        isDefaultProject: true,
        nextHref: '/settings'
      })

      fillAndSubmit()

      await waitFor(() =>
        expect(pushMock).toHaveBeenCalledWith('/settings')
      )
      expect(pushMock).not.toHaveBeenCalledWith('/about')
    })

    it('hides the Delete button', () => {
      renderComponent({
        project: defaultProject,
        isDefaultProject: true
      })

      expect(
        screen.queryByRole('button', { name: 'Delete project' })
      ).not.toBeInTheDocument()
    })

    it('hides the Delete button on default /projects edit page', () => {
      renderComponent({ project: defaultProject })

      expect(
        screen.queryByRole('button', { name: 'Delete project' })
      ).not.toBeInTheDocument()
    })

    it('shows the Delete button for other projects', () => {
      renderComponent({ project: projectFixtureBand })

      expect(
        screen.getByRole('button', { name: 'Delete project' })
      ).toBeInTheDocument()
    })
  })
})
