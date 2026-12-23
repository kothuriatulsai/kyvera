import { useState } from 'react'
import { submitQualityOrder } from '../api/qualityOrders'
import { ConfirmDialog } from './ConfirmDialog'

interface SubmitQualityOrderControlProps {
  qualityOrderId: string
  code: string
  onChanged: () => Promise<void>
}

/** Step 27 (ADR 0020): the assigned Merchandiser submits for dual sign-off,
 * once a PASS inspection result is recorded - only shown once
 * `canSubmitQualityOrder` is true, so the 409 for a not-yet-INSPECTED
 * Quality Order never reaches this control. */
export function SubmitQualityOrderControl({ qualityOrderId, code, onChanged }: SubmitQualityOrderControlProps) {
  const [confirming, setConfirming] = useState(false)

  async function handleConfirm() {
    try {
      await submitQualityOrder(qualityOrderId)
      setConfirming(false)
      await onChanged()
    } catch (err) {
      await onChanged()
      throw err
    }
  }

  return (
    <div className="control">
      <h3>Submit</h3>
      <button type="button" onClick={() => setConfirming(true)}>
        Submit for approval
      </button>
      <ConfirmDialog
        open={confirming}
        title={`Submit ${code} for approval? This locks in the inspection result and sends it to Product Designer and PMO for sign-off.`}
        confirmLabel="Submit for approval"
        onConfirm={handleConfirm}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}
