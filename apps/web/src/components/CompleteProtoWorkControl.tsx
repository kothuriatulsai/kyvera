import { useState } from 'react'
import { ApiError } from '../api/client'
import { completeProtoWork } from '../api/protoWork'

interface CompleteProtoWorkControlProps {
  protoWorkId: string
  onChanged: () => Promise<void>
}

/** The assigned MERCHANDISER marks the work done (ADR 0015 step 23, no
 * ADMIN carve-in - revised 2026-11-10). Only shown once `canCompleteProtoWork`
 * is true, so the 409 for a still-QUEUED ProtoWork never reaches this control. */
export function CompleteProtoWorkControl({ protoWorkId, onChanged }: CompleteProtoWorkControlProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleClick() {
    setBusy(true)
    setError(null)
    try {
      await completeProtoWork(protoWorkId)
      await onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
      await onChanged()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="control">
      <h3>Complete</h3>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="button" disabled={busy} onClick={handleClick}>
        {busy ? 'Completing…' : 'Mark complete'}
      </button>
    </div>
  )
}
