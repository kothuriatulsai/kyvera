import { useState, type FormEvent } from 'react'
import type { TechPackRemark } from '@kyvera/shared-types'
import { ApiError } from '../api/client'
import { addTechPackRemark, deleteTechPackRemark } from '../api/techPacks'
import { formatDate } from '../lib/format'
import { canDeleteTechPackRemark } from '../lib/sopPermissions'
import { ConfirmDialog } from './ConfirmDialog'

interface RemarkThreadProps {
  techPackId: string
  versionNumber: number
  remarks: TechPackRemark[]
  /** Whether the viewer may post here - see lib/sopPermissions.ts's canRemark. */
  canPost: boolean
  /** ADR 0018 (D1): whether the Project is ACTIVE - `deleteTechPackRemark`
   * goes through `assertProjectActive` too, so a per-remark Delete is only
   * ever offered alongside it, same as `canPost`. */
  projectActive: boolean
  /** Reload the page's data after a successful post or delete. */
  onPosted: () => Promise<void>
}

interface DeleteRemarkButtonProps {
  techPackId: string
  versionNumber: number
  remarkId: string
  onPosted: () => Promise<void>
}

function DeleteRemarkButton({ techPackId, versionNumber, remarkId, onPosted }: DeleteRemarkButtonProps) {
  const [confirming, setConfirming] = useState(false)

  async function handleDelete() {
    await deleteTechPackRemark(techPackId, versionNumber, remarkId)
    setConfirming(false)
    await onPosted()
  }

  return (
    <>
      <button type="button" onClick={() => setConfirming(true)}>
        Delete
      </button>
      <ConfirmDialog
        open={confirming}
        title="Delete this remark? This can't be undone."
        confirmLabel="Delete"
        danger
        onConfirm={handleDelete}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}

/** One version's review thread (SOP Stage 3, Engineering half) - remarks, oldest
 * first as the API already returns them, plus a post form when `canPost`. */
export function RemarkThread({
  techPackId,
  versionNumber,
  remarks,
  canPost,
  projectActive,
  onPosted,
}: RemarkThreadProps) {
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
      await addTechPackRemark(techPackId, versionNumber, trimmed)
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
      <h4>Remarks</h4>
      {remarks.length === 0 ? (
        <p className="muted">No remarks yet.</p>
      ) : (
        <ul className="notes">
          {remarks.map((remark) =>
            remark.deletedAt ? (
              <li key={remark.id} className="muted">
                <p>Remark deleted by {remark.deletedBy?.name} on {formatDate(remark.deletedAt)}.</p>
              </li>
            ) : (
              <li key={remark.id}>
                <p>{remark.body}</p>
                <span className="muted">
                  {remark.author.name} · {formatDate(remark.createdAt)}
                </span>
                {projectActive && canDeleteTechPackRemark(remark) && (
                  <DeleteRemarkButton
                    techPackId={techPackId}
                    versionNumber={versionNumber}
                    remarkId={remark.id}
                    onPosted={onPosted}
                  />
                )}
              </li>
            ),
          )}
        </ul>
      )}
      {canPost && (
        <form className="note-form" onSubmit={handleSubmit}>
          <label>
            Add a remark
            <textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button type="submit" disabled={!canSubmit}>
            {submitting ? 'Posting…' : 'Post remark'}
          </button>
        </form>
      )}
    </div>
  )
}
