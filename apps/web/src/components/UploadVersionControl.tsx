import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { uploadTechPackVersion } from '../api/techPacks'
import { fileListError, mergeFileSelections } from '../lib/attachmentValidation'
import { formatFileSize } from '../lib/format'

interface UploadVersionControlProps {
  techPackId: string
  nextVersionNumber: number
  /** Reload the page's data after a successful upload (or a failed one that
   * might mean something changed underneath - a concurrent approval, say). */
  onChanged: () => Promise<void>
}

/**
 * PRODUCT_DESIGNER/ADMIN uploads a new version. The same control for "upload
 * v1" (a fresh TechPack, or a rejection's successor, which starts with zero
 * versions) and "upload v4" on top of existing ones - `nextVersionNumber` is
 * computed by the caller either way.
 */
export function UploadVersionControl({ techPackId, nextVersionNumber, onChanged }: UploadVersionControlProps) {
  const [files, setFiles] = useState<File[]>([])
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // U1: picking files a second time adds to the selection rather than
  // replacing it - validated per batch (already-selected files passed this
  // same check when they were added, so there's nothing to re-check there).
  function handleFilesChosen(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.target.files ?? [])
    if (inputRef.current) inputRef.current.value = ''
    if (chosen.length === 0) return

    const validationError = fileListError(chosen)
    if (validationError) {
      setError(validationError)
      return
    }
    setError(null)
    setFiles((prev) => mergeFileSelections(prev, chosen))
  }

  function removeFile(index: number) {
    setFiles((prev) => prev.filter((_, i) => i !== index))
  }

  const canSubmit = files.length > 0 && !submitting

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError(null)
    try {
      const trimmedNotes = notes.trim()
      await uploadTechPackVersion(techPackId, {
        files,
        ...(trimmedNotes !== '' ? { notes: trimmedNotes } : {}),
      })
      setFiles([])
      setNotes('')
      if (inputRef.current) inputRef.current.value = ''
      await onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
      await onChanged()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="control" onSubmit={handleSubmit}>
      <h3>Upload version</h3>
      <label>
        Files
        <input ref={inputRef} type="file" multiple onChange={handleFilesChosen} />
      </label>
      {files.length > 0 && (
        <ul className="selected-files">
          {files.map((file, index) => (
            <li key={`${file.name}:${file.size}`}>
              <span>{file.name}</span> <span className="muted">({formatFileSize(file.size)})</span>
              <button
                type="button"
                className="link-button"
                aria-label={`Remove ${file.name}`}
                disabled={submitting}
                onClick={() => removeFile(index)}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <label>
        Notes <span className="muted">(optional)</span>
        <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={!canSubmit}>
        {submitting ? 'Uploading…' : `Upload v${nextVersionNumber}`}
      </button>
    </form>
  )
}
