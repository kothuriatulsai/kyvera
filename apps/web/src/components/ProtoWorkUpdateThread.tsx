import { useState, type FormEvent } from 'react'
import type { ProtoWorkUpdate } from '@kyvera/shared-types'
import { ApiError } from '../api/client'
import { addProtoWorkUpdate } from '../api/protoWork'
import { formatDate } from '../lib/format'

interface ProtoWorkUpdateThreadProps {
  protoWorkId: string
  updates: ProtoWorkUpdate[]
  /** Whether the viewer may post here - see lib/sopPermissions.ts's canPostProtoWorkUpdate. */
  canPost: boolean
  onPosted: () => Promise<void>
}

/** Stage 5's "remarks/chat updates" (ADR 0015 step 21) - a working log for
 * whoever's tracking the work, oldest first as the API already returns
 * them. Unlike `RemarkThread`, this isn't a turn-based review thread, so
 * there's no author-role logic here at all - just who can post. */
export function ProtoWorkUpdateThread({ protoWorkId, updates, canPost, onPosted }: ProtoWorkUpdateThreadProps) {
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
      await addProtoWorkUpdate(protoWorkId, { body: trimmed })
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
