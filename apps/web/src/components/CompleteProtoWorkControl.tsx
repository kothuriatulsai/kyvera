import { useState } from 'react'
import { completeProtoWork } from '../api/protoWork'
import { ConfirmDialog } from './ConfirmDialog'

interface CompleteProtoWorkControlProps {
  protoWorkId: string
  code: string
  onChanged: () => Promise<void>
}

/** The assigned MERCHANDISER marks the work done (ADR 0015 step 23, no
 * ADMIN carve-in - revised 2026-11-10). Only shown once `canCompleteProtoWork`
 * is true, so the 409 for a still-QUEUED ProtoWork never reaches this control. */
export function CompleteProtoWorkControl({ protoWorkId, code, onChanged }: CompleteProtoWorkControlProps) {
  const [confirming, setConfirming] = useState(false)

  async function handleConfirm() {
    try {
      await completeProtoWork(protoWorkId)
      setConfirming(false)
      await onChanged()
    } catch (err) {
      await onChanged()
      throw err
    }
  }

  return (
    <div className="control">
      <h3>Complete</h3>
      <button type="button" onClick={() => setConfirming(true)}>
        Mark complete
      </button>
      <ConfirmDialog
        open={confirming}
        title={`Mark ${code} complete? It closes out and drops off the active Work Queue - no more updates or delivery reconfirmations. Can't be undone.`}
        confirmLabel="Mark complete"
        onConfirm={handleConfirm}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}
