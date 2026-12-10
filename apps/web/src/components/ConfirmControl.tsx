import { useState } from 'react'
import { confirmTechPackVersion } from '../api/techPacks'
import { ConfirmDialog } from './ConfirmDialog'

interface ConfirmControlProps {
  techPackId: string
  code: string
  versionNumber: number
  onChanged: () => Promise<void>
}

/** ENGINEERING confirms the latest version, shown only while it's unconfirmed. */
export function ConfirmControl({ techPackId, code, versionNumber, onChanged }: ConfirmControlProps) {
  const [confirming, setConfirming] = useState(false)

  async function handleConfirm() {
    try {
      await confirmTechPackVersion(techPackId, versionNumber)
      setConfirming(false)
      await onChanged()
    } catch (err) {
      // A 409 usually means the version changed underneath (a concurrent
      // upload, say) - reload so the page reflects it.
      await onChanged()
      throw err
    }
  }

  return (
    <div className="control">
      <h3>Confirm</h3>
      <p className="muted">Confirms v{versionNumber} is ready for Management's decision.</p>
      <button type="button" onClick={() => setConfirming(true)}>
        Confirm v{versionNumber}
      </button>
      <ConfirmDialog
        open={confirming}
        title={`Confirm ${code} v${versionNumber}? Management will be asked to approve or reject it.`}
        confirmLabel="Confirm"
        onConfirm={handleConfirm}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}
