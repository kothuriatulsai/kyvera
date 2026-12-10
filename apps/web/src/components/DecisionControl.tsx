import { useState } from 'react'
import type { ApprovalDecision, DecideTechPackVersionResponse } from '@kyvera/shared-types'
import { decideTechPackVersion } from '../api/techPacks'
import { ConfirmDialog } from './ConfirmDialog'

interface DecisionControlProps {
  techPackId: string
  code: string
  versionNumber: number
  /** Reports the full response up to the parent on success, which shows the
   * outcome (link to the new Proto Request, or to the successor TechPack) -
   * not here, since the parent's own reload (see `onChanged`) can make this
   * control stop being shown at all (once decided, `canDecide` is false)
   * before a result rendered *in* this component would ever be seen. */
  onDecided: (response: DecideTechPackVersionResponse) => Promise<void>
  /** Reload the page's data after a failed attempt - a 409 usually means the
   * TechPack's state changed underneath (a concurrent upload, say). */
  onChanged: () => Promise<void>
}

/** MANAGEMENT's Approve/Reject on the confirmed, latest version. Shown only
 * once Engineering has confirmed it - see lib/sopPermissions.ts's canDecide.
 * N2: picking a decision just opens a ConfirmDialog - the notes field (its
 * required-reason form when rejecting) lives inside that dialog, not the
 * page, so the irreversible action and its justification are seen together. */
export function DecisionControl({ techPackId, code, versionNumber, onDecided, onChanged }: DecisionControlProps) {
  const [decision, setDecision] = useState<ApprovalDecision | null>(null)
  const [notes, setNotes] = useState('')
  const [confirming, setConfirming] = useState(false)

  const trimmed = notes.trim()
  const rejectingWithoutNotes = decision === 'REJECTED' && trimmed === ''

  async function handleConfirm() {
    if (decision === null) return
    try {
      const response = await decideTechPackVersion(techPackId, versionNumber, {
        decision,
        ...(trimmed !== '' ? { notes: trimmed } : {}),
      })
      setConfirming(false)
      await onDecided(response)
    } catch (err) {
      // A 409 usually means the TechPack's state changed underneath (a
      // concurrent upload, say) - reload so the page reflects it, same as
      // before this was wrapped in a ConfirmDialog.
      await onChanged()
      throw err
    }
  }

  return (
    <div className="control">
      <h3>Decision</h3>
      <p className="muted">Decides v{versionNumber}, now that Engineering has confirmed it.</p>

      <fieldset>
        <legend>Decision</legend>
        <label className="choice">
          <input
            type="radio"
            name="decision"
            checked={decision === 'APPROVED'}
            onChange={() => setDecision('APPROVED')}
          />
          Approved
        </label>
        <label className="choice">
          <input
            type="radio"
            name="decision"
            checked={decision === 'REJECTED'}
            onChange={() => setDecision('REJECTED')}
          />
          Rejected
        </label>
      </fieldset>

      <ul className="consequences">
        <li>
          <strong>Approved</strong> creates a Proto Request pinned to v{versionNumber}.
        </li>
        <li>
          <strong>Rejected</strong> voids this Tech Pack and starts a new one under the same Project, using your
          notes as the reason.
        </li>
      </ul>

      <button type="button" disabled={decision === null} onClick={() => setConfirming(true)}>
        {decision === 'APPROVED' ? 'Approve' : decision === 'REJECTED' ? 'Reject' : 'Submit decision'}
      </button>

      <ConfirmDialog
        open={confirming}
        title={
          decision === 'APPROVED'
            ? `Approve ${code} v${versionNumber}? This creates a Proto Request and starts Stage 4. Can't be undone.`
            : `Reject ${code} v${versionNumber}? This voids ${code} and starts a new Tech Pack under the same Project, using your notes as the reason. Can't be undone.`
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
        <p className="muted">
          {decision === 'REJECTED' ? 'Required when rejecting.' : 'Optional when approving.'}
        </p>
      </ConfirmDialog>
    </div>
  )
}
