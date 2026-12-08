/** False where the browser can't build a `FileList`. */
export function setInputFiles(
  input: HTMLInputElement,
  files: File[]
): boolean {
  try {
    const transfer = new DataTransfer()
    files.forEach((file) => transfer.items.add(file))
    input.files = transfer.files
    return true
  } catch {
    return false
  }
}
