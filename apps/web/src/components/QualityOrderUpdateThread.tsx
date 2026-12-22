import { useState, type FormEvent } from 'react'
import type { QualityOrderUpdate } from '@kyvera/shared-types'
import { ApiError } from '../api/client'
import { addQualityOrderUpdate } from '../api/qualityOrders'
import { formatDate } from '../lib/format'

interface QualityOrderUpdateThreadProps {
  qualityOrderId: string
  updates: QualityOrderUpdate[]
  /** Whether the viewer may post here - see lib/sopPermissions.ts's canPostQualityOrderUpdate. */
  canPost: boolean
  onPosted: () => Promise<void>
}

/** Stage 6's chat/update log (ADR 0020), the Merchandiser-only analogue of
 * `ProtoWorkUpdateThread` - the assigned Merchandiser only (no PMO/
 * ENGINEERING carve-in, unlike Proto Work's own thread), oldest first. */
export function QualityOrderUpdateThread({ qualityOrderId, updates, canPost, onPosted }: QualityOrderUpdateThreadProps) {
  const [body, setBody] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const trimmed = body.trim()
  const canSubmit = trimmed !== '' && !submitting

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError(null)
    try {
      await addQualityOrderUpdate(qualityOrderId, { body: trimmed })
      setBody('')
      await onPosted()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="remarks">
      {updates.length === 0 ? (
        <p className="muted">No updates yet.</p>
      ) : (
        <ul className="notes">
          {updates.map((update) => (
            <li key={update.id}>
              <p>{update.body}</p>
              <span className="muted">
                {update.author.name} · {formatDate(update.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canPost && (
        <form className="note-form" onSubmit={handleSubmit}>
          <label>
            Add an update
            <textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button type="submit" disabled={!canSubmit}>
            {submitting ? 'Posting…' : 'Post update'}
          </button>
        </form>
      )}
    </div>
  )
}
