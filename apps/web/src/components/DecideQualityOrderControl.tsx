import { useState } from 'react'
import type { ApprovalDecision } from '@kyvera/shared-types'
import { decideQualityOrder } from '../api/qualityOrders'
import { ConfirmDialog } from './ConfirmDialog'

interface DecideQualityOrderControlProps {
  qualityOrderId: string
  code: string
  onChanged: () => Promise<void>
}

/**
 * §13's dual sign-off (ADR 0020) - PRODUCT_DESIGNER's or PMO's own
 * decision, whichever role the caller holds (the API infers which slot
 * this fills from the actor's role, lib/sopPermissions.ts's
 * `canDecideQualityOrder` decides whether to show this at all). A REJECTED
 * decision archives the current round and resets to REWORK; both parties
 * APPROVED moves to APPROVED and auto-creates Shipping.
 */
export function DecideQualityOrderControl({ qualityOrderId, code, onChanged }: DecideQualityOrderControlProps) {
  const [decision, setDecision] = useState<ApprovalDecision | null>(null)
  const [notes, setNotes] = useState('')
  const [confirming, setConfirming] = useState(false)

  const trimmed = notes.trim()
  const rejectingWithoutNotes = decision === 'REJECTED' && trimmed === ''

  async function handleConfirm() {
    if (decision === null) return
    try {
      await decideQualityOrder(qualityOrderId, {
        decision,
        ...(trimmed !== '' ? { notes: trimmed } : {}),
      })
      setConfirming(false)
      await onChanged()
    } catch (err) {
      await onChanged()
      throw err
    }
  }

  return (
    <div className="control">
      <h3>Decision</h3>

      <fieldset>
        <legend>Decision</legend>
        <label className="choice">
          <input
            type="radio"
            name="qo-decision"
            checked={decision === 'APPROVED'}
            onChange={() => setDecision('APPROVED')}
          />
          Approved
        </label>
        <label className="choice">
          <input
            type="radio"
            name="qo-decision"
            checked={decision === 'REJECTED'}
            onChange={() => setDecision('REJECTED')}
          />
          Rejected
        </label>
      </fieldset>

      <ul className="consequences">
        <li>
          <strong>Approved</strong> counts as your own sign-off. Once both Product Designer and PMO have approved,
          this creates a Shipping record.
        </li>
        <li>
          <strong>Rejected</strong> sends {code} back for rework, using your notes as the reason.
        </li>
      </ul>

      <button type="button" disabled={decision === null} onClick={() => setConfirming(true)}>
        {decision === 'APPROVED' ? 'Approve' : decision === 'REJECTED' ? 'Reject' : 'Submit decision'}
      </button>

      <ConfirmDialog
        open={confirming}
        title={
          decision === 'APPROVED'
            ? `Approve ${code}? Can't be undone.`
            : `Reject ${code}? This sends it back for rework, using your notes as the reason. Can't be undone.`
        }
        confirmLabel={decision === 'APPROVED' ? 'Approve' : 'Reject'}
        confirmDisabled={rejectingWithoutNotes}
        danger={decision === 'REJECTED'}
        onConfirm={handleConfirm}
        onCancel={() => setConfirming(false)}
      >
        <label>
          Notes
          <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <p className="muted">{decision === 'REJECTED' ? 'Required when rejecting.' : 'Optional when approving.'}</p>
      </ConfirmDialog>
    </div>
  )
}
