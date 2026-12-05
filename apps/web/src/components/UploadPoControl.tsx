import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { uploadPo } from '../api/protoRequests'
import { fileListError } from '../lib/attachmentValidation'

interface UploadPoControlProps {
  protoRequestId: string
  /** Reload the page's data after a successful upload (or a failed one that
   * might mean something changed underneath). */
  onChanged: () => Promise<void>
}

/** FINANCE/ADMIN uploads exactly one PO document (ADR 0015 step 17) - a
 * single file, unlike `UploadVersionControl`'s multi-file Tech Pack form. */
export function UploadPoControl({ protoRequestId, onChanged }: UploadPoControlProps) {
  const [file, setFile] = useState<File | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  function handleFileChosen(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.target.files ?? [])
    const validationError = fileListError(chosen)
    setError(validationError)
    setFile(validationError ? null : (chosen[0] ?? null))
    if (validationError && inputRef.current) inputRef.current.value = ''
  }

  const canSubmit = file !== null && !submitting

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit || !file) return

    setSubmitting(true)
    setError(null)
    try {
      await uploadPo(protoRequestId, file)
      setFile(null)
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
      <h3>Upload PO</h3>
      <label>
        File
        <input ref={inputRef} type="file" onChange={handleFileChosen} />
      </label>
      {file && <p>{file.name}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={!canSubmit}>
        {submitting ? 'Uploading…' : 'Upload PO'}
      </button>
    </form>
  )
}
