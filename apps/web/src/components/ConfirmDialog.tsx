import { useState, type ReactNode } from 'react'
import { ApiError } from '../api/client'
import { Modal } from './Modal'

interface ConfirmDialogProps {
  open: boolean
  /** States exactly what will happen, e.g. "Approve TP-000012 v3? This
   * creates a Proto Request and can't be undone." */
  title: string
  /** Extra content below the message - e.g. Reject's own required reason
   * field lives here, inside the dialog, rather than a separate prompt. */
  children?: ReactNode
  confirmLabel?: string
  /** Disables Confirm beyond the in-flight check - e.g. a required reason
   * field that's still empty. */
  confirmDisabled?: boolean
  /** Styles the confirm button as destructive (e.g. Reject) - red, not the
   * default neutral button. */
  danger?: boolean
  /**
   * The action itself. If it throws, the dialog shows the error and stays
   * open so the admin can retry; on success, closing the dialog is the
   * caller's own responsibility (normally as part of the same handler, once
   * whatever follow-up - reloading a list, say - is also done).
   */
  onConfirm: () => Promise<void>
  onCancel: () => void
}

/**
 * N2: one reusable confirmation modal for every approval, completion, and
 * destructive action - never `window.confirm`. Focus-trapped (via `Modal`),
 * Esc cancels, the confirm button shows progress and can't be
 * double-submitted.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = 'Confirm',
  confirmDisabled,
  danger,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Each time the dialog opens fresh (e.g. for a different row), start
  // clean rather than showing a previous attempt's stale error - adjusted
  // during render (React's own guidance for "reset state when a prop
  // changes"), not in an effect.
  const [lastOpen, setLastOpen] = useState(open)
  if (open !== lastOpen) {
    setLastOpen(open)
    if (open) {
      setSubmitting(false)
      setError(null)
    }
  }

  async function handleConfirm() {
    setSubmitting(true)
    setError(null)
    try {
      await onConfirm()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
      setSubmitting(false)
    }
  }

  return (
    <Modal open={open} onClose={() => !submitting && onCancel()} label={title}>
      <div className="confirm">
        <p>{title}</p>
        {children}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="confirm-buttons">
        <button
          type="button"
          className={danger ? 'button-danger' : undefined}
          onClick={handleConfirm}
          disabled={submitting || confirmDisabled}
        >
          {submitting ? `${confirmLabel}…` : confirmLabel}
        </button>
        <button type="button" onClick={onCancel} disabled={submitting}>
          Cancel
        </button>
      </div>
    </Modal>
  )
}
