import { XMarkIcon } from '@heroicons/react/16/solid'
import clsx from 'clsx'
import React, {
  useEffect,
  useEffectEvent,
  useRef,
  useState
} from 'react'

import type { Image } from '@/lib/images/schemas/db'
import {
  acceptedFormatsText,
  acceptedImageTypes,
  formatMegabytes,
  imageAspect,
  MAX_INPUT_PIXELS,
  MAX_UPLOAD_FILE_SIZE,
  MIN_SHORT_EDGE,
  tooManyPixelsMessage,
  tooSmallMessage
} from '@/lib/images/util'
import { FieldErrorList } from '@/ui/form/field-error-list'
import styles from '@/ui/form/form.module.scss'
import type { InputProps } from '@/ui/form/input'
import { Input } from '@/ui/form/input'
import { setInputFiles } from '@/ui/form/input-files'
import {
  ImageUploadError,
  uploadImageFile
} from '@/ui/images/direct-upload'
import { useNamePrefix } from '@/ui/item-picker/name-prefix'
import { useObjectUrl } from '@/ui/use-object-url'

/**
 * Marks a file input whose picked file has no upload id yet (still
 * being read, or uploading); see `Form`.
 */
export const UPLOADING_ATTRIBUTE = 'data-uploading'

/** Refused by the checks on picking it, or later by its upload. */
export type FileRejectStage = 'check' | 'upload'

export function FileInputImage({
  ariaControls,
  isExpanded,
  label,
  className,
  description,
  defaultValue,
  validationText,
  value,
  errors,
  attributes,
  isLabelHidden,
  onChange,
  ref,
  image,
  isReplaceable = true,
  isSvgAllowed = false,
  onBusyChange,
  initialFile,
  onExtraFiles,
  onReject
}: Omit<InputProps<HTMLInputElement>, 'children' | 'onChange'> & {
  ariaControls?: string
  isExpanded?: boolean
  image?: Partial<Image>
  /**
   * False for a saved image: its file never changes, so only the
   * preview shows. To change the picture, add a new image.
   */
  isReplaceable?: boolean
  /** Only the site icon and logo pickers take an SVG */
  isSvgAllowed?: boolean
  onChange?: (
    fileName: string,
    aspectRatio: number | undefined,
    isDirty: boolean
  ) => void
  /** True from picking a file until its upload id is in */
  onBusyChange?: (isBusy: boolean) => void
  /** Taken on mount as if picked here (one of a multi-file pick) */
  initialFile?: File
  /** Allows several files: all but the first are passed on */
  onExtraFiles?: (files: File[]) => void
  /** A file was refused: the caller shows `message`, not this input */
  onReject?: (message: string, stage: FileRejectStage) => void
}) {
  const acceptedTypes = acceptedImageTypes(isSvgAllowed)
  const [file, setFile] = useState<File | null>(null)
  // made by an effect, so it's fresh again after the page is shown
  const previewUrl = useObjectUrl(file)
  // the picked file once its size checks pass; only then does it upload
  const [checkedFile, setCheckedFile] = useState<File | null>(null)
  const savedAspect = image?.url ? imageAspect(image) : undefined
  const [_aspectRatio, setAspectRatio] = useState<number | undefined>(
    savedAspect
  )
  const [imageUrl, setImageUrl] = useState<string | undefined>(
    image?.url || undefined
  )
  const [loadError, setLoadError] = useState<string | null>(null)
  const [uploadId, setUploadId] = useState<string | null>(null)
  // 0–100 once the upload reports progress
  const [progress, setProgress] = useState<number | null>(null)
  const namePrefix = useNamePrefix()
  // from the pick, not just the upload: until the id arrives the form
  // has nothing to submit for this file
  const isBusy = !!file && !uploadId
  const isUploading =
    !!checkedFile && checkedFile === file && !uploadId
  // A file input's value can only be cleared via the live DOM node
  // (React can't set it), so keep a ref to reset it when the preview is
  // cleared, otherwise the input keeps showing the old filename.
  const inputRef = useRef<HTMLInputElement | null>(null)

  function setInputRef(el: HTMLInputElement | null) {
    inputRef.current = el
    ref?.(el)
  }

  function clearFileInput() {
    if (inputRef.current) inputRef.current.value = ''
  }

  function resetUpload() {
    setCheckedFile(null)
    setUploadId(null)
    setProgress(null)
  }

  useEffect(() => {
    onBusyChange?.(isBusy)
  }, [isBusy, onBusyChange])

  const reportChange = useEffectEvent(
    (fileName: string, aspectRatio: number | undefined) =>
      onChange?.(fileName, aspectRatio, true)
  )

  const rejectFile = useEffectEvent(
    (message: string, stage: FileRejectStage) => {
      resetUpload()
      setFile(null)
      setImageUrl(undefined)
      setAspectRatio(undefined)
      setLoadError(message)
      onChange?.('', undefined, true)
      clearFileInput()
      onReject?.(message, stage)
    }
  )

  // once per picked file: a page shown again keeps its checked file
  useEffect(() => {
    if (!file || !previewUrl || checkedFile === file) return
    const img = new Image()
    img.onload = () => {
      const width = img.naturalWidth
      const height = img.naturalHeight
      // vectors scale, so their pixel size doesn't matter
      const isVector = file.type === 'image/svg+xml'
      if (!isVector && Math.min(width, height) < MIN_SHORT_EDGE) {
        rejectFile(`${tooSmallMessage(file.name)}.`, 'check')
        return
      }
      if (!isVector && width * height > MAX_INPUT_PIXELS) {
        rejectFile(`${tooManyPixelsMessage(file.name)}.`, 'check')
        return
      }
      // a viewBox-only SVG can load with no intrinsic size; square for
      // the preview, the server reads its real shape
      const ratio = width && height ? width / height : 1
      setAspectRatio(ratio)
      reportChange(file.name, ratio)
      setCheckedFile(file)
    }
    img.onerror = () => {
      rejectFile(
        `"${file.name}" couldn't be loaded as an image. Choose a different file.`,
        'check'
      )
    }
    img.src = previewUrl
    return () => {
      img.onload = null
      img.onerror = null
    }
  }, [file, previewUrl, checkedFile])

  // hiding the page aborts it; showing it again restarts it
  useEffect(() => {
    if (!checkedFile || checkedFile !== file || uploadId) return
    const controller = new AbortController()
    uploadImageFile(checkedFile, {
      isSvgAllowed,
      signal: controller.signal,
      onProgress: (percentage) => {
        if (!controller.signal.aborted) setProgress(percentage)
      }
    }).then(
      (id) => {
        if (controller.signal.aborted) return
        setUploadId(id)
        setProgress(null)
      },
      (err: unknown) => {
        if (controller.signal.aborted) return
        console.error('Image upload failed:', err)
        rejectFile(
          err instanceof ImageUploadError
            ? err.message
            : `"${checkedFile.name}" couldn't be uploaded. Check your connection and choose it again.`,
          'upload'
        )
      }
    )
    return () => {
      controller.abort()
      // a restart reports from 0, not the cut-off attempt's progress
      setProgress(null)
    }
  }, [checkedFile, file, uploadId, isSvgAllowed])

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const [selectedFile = null, ...extraFiles] = Array.from(
      e.target.files ?? []
    )
    if (extraFiles.length > 0 && onExtraFiles && selectedFile) {
      if (setInputFiles(e.target, [selectedFile])) {
        onExtraFiles(extraFiles)
      } else {
        // no `DataTransfer`, so no other input can take them
        extraFiles.forEach(({ name }) =>
          onReject?.(
            `"${name}" couldn't be added. Choose one file at a time.`,
            'check'
          )
        )
      }
    }
    selectFile(selectedFile)
  }

  function selectFile(selectedFile: File | null) {
    setLoadError(null)
    resetUpload()
    if (!selectedFile) {
      setAspectRatio(imageUrl ? savedAspect : undefined)
      onChange?.('', undefined, true)
      setFile(null)
      return
    }
    // `accept` only filters the picker; drag-and-drop and "All files" bypass it
    const fileError = !acceptedTypes.includes(selectedFile.type)
      ? `"${selectedFile.name}" isn't a supported image. Choose a ${acceptedFormatsText(isSvgAllowed)}.`
      : selectedFile.size > MAX_UPLOAD_FILE_SIZE
        ? `"${selectedFile.name}" is too large. Choose a file under ${formatMegabytes(MAX_UPLOAD_FILE_SIZE)}.`
        : null
    if (fileError) {
      setAspectRatio(imageUrl ? savedAspect : undefined)
      setFile(null)
      setLoadError(fileError)
      onChange?.('', undefined, true)
      // so re-selecting the same file re-fires change
      clearFileInput()
      onReject?.(fileError, 'check')
      return
    }
    setFile(selectedFile)
  }

  // once, so a strict-mode effect re-run doesn't pick it twice
  const isInitialFileTaken = useRef(false)
  const takeInitialFile = useEffectEvent(() => {
    if (!initialFile || isInitialFileTaken.current) return
    isInitialFileTaken.current = true
    // validation and the picker's chip read the input, not this state
    if (inputRef.current)
      setInputFiles(inputRef.current, [initialFile])
    selectFile(initialFile)
  })
  useEffect(() => takeInitialFile(), [])

  function onRemovePreviewImage() {
    resetUpload()
    setAspectRatio(imageUrl ? savedAspect : undefined)
    onChange?.('', undefined, true)
    setFile(null)
    clearFileInput()
  }

  function onReplaceImage() {
    inputRef.current?.click()
  }

  function onRemoveSavedImage() {
    // keep changes local to this component in case we want to cancel.
    // server will prefer the new input file and require it once the url is removed
    setImageUrl(undefined)
  }

  const ownErrors = loadError && !onReject ? [loadError] : []
  const shownErrors = [...(errors ?? []), ...ownErrors]

  if (!isReplaceable && imageUrl) {
    return (
      <div className={clsx(styles['file-input'])}>
        <figure
          className={clsx(styles['image-preview'], 'item-preview')}
          style={{
            aspectRatio: _aspectRatio
              ? _aspectRatio.toString()
              : 'auto'
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageUrl} alt='Saved image preview' />
        </figure>
      </div>
    )
  }

  return (
    <div
      className={clsx(styles['file-input'])}
      {...{ [UPLOADING_ATTRIBUTE]: isBusy || undefined }}
    >
      {file && (
        <>
          <input
            type='hidden'
            name={`${namePrefix}uploadId`}
            value={uploadId ?? ''}
          />
          <input
            type='hidden'
            name={`${namePrefix}uploadFilename`}
            value={file.name}
          />
        </>
      )}
      {file && !uploadId && (
        <progress
          className={styles['upload-progress']}
          max={100}
          // indeterminate while the file is checked
          value={isUploading ? (progress ?? 0) : undefined}
          // focused when a picker can't close this draft yet
          tabIndex={-1}
          aria-label={`${isUploading ? 'Uploading' : 'Checking'} ${file.name}`}
        >
          {isUploading && `${Math.round(progress ?? 0)}%`}
        </progress>
      )}
      {(file || imageUrl) && (
        <>
          <figure
            className={clsx(styles['image-preview'], 'item-preview')}
            style={{
              aspectRatio: _aspectRatio
                ? _aspectRatio.toString()
                : 'auto'
            }}
          >
            {/* Clicking the preview reopens the picker to swap the file. */}
            <button
              type='button'
              title='Replace image'
              aria-label='Replace image'
              onClick={onReplaceImage}
              className={styles['replace-image']}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={file ? previewUrl : imageUrl}
                alt='Uploaded image preview'
              />
            </button>
            <button
              title='Remove image'
              aria-label='Remove image'
              aria-controls={ariaControls}
              aria-expanded={isExpanded}
              type='button'
              onClick={
                file ? onRemovePreviewImage : onRemoveSavedImage
              }
              className='button-icon button-primary'
            >
              <XMarkIcon />
            </button>
          </figure>
          {/* the input, and its errors, hide behind the preview */}
          <FieldErrorList errors={shownErrors} />
        </>
      )}
      <Input
        ref={setInputRef}
        attributes={{
          ...attributes,
          name: attributes?.name || 'file',
          type: 'file',
          accept: acceptedTypes.join(','),
          multiple: !!onExtraFiles,
          hidden: !!(file || imageUrl),
          // Required only until an image is chosen unless the caller overrides
          required:
            attributes?.required !== false && !file && !imageUrl
        }}
        className={className}
        description={description}
        defaultValue={defaultValue}
        errors={shownErrors}
        validationText={validationText}
        value={value}
        isLabelHidden={isLabelHidden}
        label={label}
        onChange={onFileChange}
      />
    </div>
  )
}
