import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import type { QaInspectionResult } from '@kyvera/shared-types'
import { ApiError } from '../api/client'
import { enterInspectionResult } from '../api/qualityOrders'
import { fileListError, mergeFileSelections } from '../lib/attachmentValidation'
import { formatFileSize } from '../lib/format'

interface EnterInspectionResultControlProps {
  qualityOrderId: string
  onChanged: () => Promise<void>
}

/**
 * Step 26 (ADR 0020): the assigned Merchandiser's outcome + notes + zero or
 * more report files, in one multipart request - no file is required (the
 * SOP's own step 26 just says "quality results", with no enumerated
 * attachment requirement). A FAIL outcome moves the Quality Order straight
 * to REWORK (point 2a) - there is no separate "submit" step for a FAIL to
 * ever reach.
 */
export function EnterInspectionResultControl({ qualityOrderId, onChanged }: EnterInspectionResultControlProps) {
  const [outcome, setOutcome] = useState<QaInspectionResult | null>(null)
  const [notes, setNotes] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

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

  const canSubmit = outcome !== null && !submitting

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit || outcome === null) return

    setSubmitting(true)
    setError(null)
    try {
      const trimmedNotes = notes.trim()
      await enterInspectionResult(qualityOrderId, {
        outcome,
        ...(trimmedNotes !== '' ? { notes: trimmedNotes } : {}),
        files,
      })
      setOutcome(null)
      setNotes('')
      setFiles([])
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
      <h3>Enter inspection result</h3>
      <fieldset>
        <legend>Outcome</legend>
        <label className="choice">
          <input type="radio" name="outcome" checked={outcome === 'PASS'} onChange={() => setOutcome('PASS')} />
          Pass
        </label>
        <label className="choice">
          <input type="radio" name="outcome" checked={outcome === 'FAIL'} onChange={() => setOutcome('FAIL')} />
          Fail
        </label>
      </fieldset>
      {outcome === 'FAIL' && (
        <p className="muted">A FAIL result moves this Quality Order straight to rework - re-inspection will be needed.</p>
      )}
      <label>
        Notes <span className="muted">(optional)</span>
        <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <label>
        Report file(s) <span className="muted">(optional)</span>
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
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={!canSubmit}>
        {submitting ? 'Saving…' : 'Save inspection result'}
      </button>
    </form>
  )
}
