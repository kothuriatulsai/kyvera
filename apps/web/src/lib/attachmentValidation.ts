import { ALLOWED_ATTACHMENT_EXTENSIONS, isAllowedAttachmentExtension, MAX_ATTACHMENT_SIZE_BYTES } from '@kyvera/shared-types'

const MAX_SIZE_MB = MAX_ATTACHMENT_SIZE_BYTES / (1024 * 1024)

/**
 * The same rule the API's `attachmentUpload` middleware enforces (same
 * shared-types constants, so the two can't drift) - checked here first, by
 * every upload form, so a disallowed file never leaves the browser.
 */
export function fileListError(files: File[]): string | null {
  if (files.length === 0) return 'Select at least one file.'
  for (const file of files) {
    if (!isAllowedAttachmentExtension(file.name)) {
      return `${file.name} has a file type that is not allowed. Allowed types: ${ALLOWED_ATTACHMENT_EXTENSIONS.join(', ')}.`
    }
    if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
      return `${file.name} exceeds the maximum upload size (${MAX_SIZE_MB} MB).`
    }
  }
  return null
}

function fileIdentity(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`
}

/**
 * U1: picking files a second (or third...) time must *add* to the current
 * selection, not replace it - `<input type="file" multiple>`'s own
 * behavior otherwise. A file already selected (same name + size +
 * `lastModified` - the cheapest reasonable identity check without reading
 * file contents) is dropped from `added` rather than appended again.
 */
export function mergeFileSelections(existing: File[], added: File[]): File[] {
  const seen = new Set(existing.map(fileIdentity))
  const merged = [...existing]
  for (const file of added) {
    const key = fileIdentity(file)
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(file)
  }
  return merged
}
