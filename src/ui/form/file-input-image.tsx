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
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const savedAspect = image?.url ? imageAspect(image) : undefined
  const [_aspectRatio, setAspectRatio] = useState<number | undefined>(
    savedAspect
  )
  const [imageUrl, setImageUrl] = useState<string | undefined>(
    image?.url || undefined
  )
  const [loadError, setLoadError] = useState<string | null>(null)
  const [uploadId, setUploadId] = useState<string | null>(null)
  // 0–100 while uploading, else null
  const [progress, setProgress] = useState<number | null>(null)
  const uploadRef = useRef<{
    file: File
    controller: AbortController
  } | null>(null)
  const namePrefix = useNamePrefix()
  const isUploading = progress !== null
  // from the pick, not just the upload: until the id arrives the form
  // has nothing to submit for this file
  const isBusy = !!file && !uploadId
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

  function cancelUpload() {
    uploadRef.current?.controller.abort()
    uploadRef.current = null
    setUploadId(null)
    setProgress(null)
  }

  useEffect(() => {
    onBusyChange?.(isBusy)
  }, [isBusy, onBusyChange])

  // abort an in-flight upload on unmount
  useEffect(() => () => uploadRef.current?.controller.abort(), [])

  // an effect event: the preview effect re-runs only on its own deps
  const startUpload = useEffectEvent(function startUpload(
    selectedFile: File,
    onError: (message: string) => void
  ) {
    // the preview effect re-runs when `onChange` changes identity
    if (uploadRef.current?.file === selectedFile) return
    uploadRef.current?.controller.abort()
    const controller = new AbortController()
    uploadRef.current = { file: selectedFile, controller }
    setUploadId(null)
    setProgress(0)
    uploadImageFile(selectedFile, {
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
        onError(
          err instanceof ImageUploadError
            ? err.message
            : `"${selectedFile.name}" couldn't be uploaded. Check your connection and choose it again.`
        )
      }
    )
  })

  const reportRejection = useEffectEvent(
    (message: string, stage: FileRejectStage) =>
      onReject?.(message, stage)
  )

  useEffect(() => {
    if (!file || !previewUrl) {
      return
    }
    function rejectFile(
      message: string,
      stage: FileRejectStage = 'check'
    ) {
      cancelUpload()
      setPreviewUrl(null)
      setFile(null)
      setImageUrl(undefined)
      setAspectRatio(undefined)
      setLoadError(message)
      onChange?.('', undefined, true)
      clearFileInput()
      reportRejection(message, stage)
    }
    const img = new Image()
    img.src = previewUrl
    img.onload = () => {
      const width = img.naturalWidth
      const height = img.naturalHeight
      // vectors scale, so their pixel size doesn't matter
      const isVector = file.type === 'image/svg+xml'
      if (!isVector && Math.min(width, height) < MIN_SHORT_EDGE) {
        rejectFile(`${tooSmallMessage(file.name)}.`)
        return
      }
      if (!isVector && width * height > MAX_INPUT_PIXELS) {
        rejectFile(`${tooManyPixelsMessage(file.name)}.`)
        return
      }
      // a viewBox-only SVG can load with no intrinsic size; square for
      // the preview, the server reads its real shape
      const ratio = width && height ? width / height : 1
      setAspectRatio(ratio)
      onChange?.(file.name, ratio, true)
      startUpload(file, (message) => rejectFile(message, 'upload'))
    }
    img.onerror = () => {
      rejectFile(
        `"${file.name}" couldn't be loaded as an image. Choose a different file.`
      )
    }
    return () => {
      img.onload = null
      img.onerror = null
    }
  }, [file, previewUrl, onChange])

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl)
      }
    }
  }, [previewUrl])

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
    cancelUpload()
    if (!selectedFile) {
      setPreviewUrl(null)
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
      setPreviewUrl(null)
      setAspectRatio(imageUrl ? savedAspect : undefined)
      setFile(null)
      setLoadError(fileError)
      onChange?.('', undefined, true)
      // so re-selecting the same file re-fires change
      clearFileInput()
      onReject?.(fileError, 'check')
      return
    }
    const url = URL.createObjectURL(selectedFile)
    setPreviewUrl(url)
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
    cancelUpload()
    setPreviewUrl(null)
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
      {isUploading && (
        <progress
          className={styles['upload-progress']}
          max={100}
          value={progress}
          aria-label={`Uploading ${file?.name ?? 'image'}`}
        >
          {Math.round(progress)}%
        </progress>
      )}
      {(previewUrl || imageUrl) && (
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
                src={previewUrl || imageUrl}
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
                previewUrl ? onRemovePreviewImage : onRemoveSavedImage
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
          hidden: !!(previewUrl || imageUrl),
          // Required only until an image is chosen unless the caller overrides
          required:
            attributes?.required !== false && !previewUrl && !imageUrl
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
