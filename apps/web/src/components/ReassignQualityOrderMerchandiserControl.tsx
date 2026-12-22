import { useState } from 'react'
import { Link } from 'react-router'
import { fetchProjectMembers } from '../api/projects'
import { reassignQualityOrderMerchandiser } from '../api/qualityOrders'
import { useAsync } from '../hooks/useAsync'
import { AsyncView } from './AsyncView'
import { ConfirmDialog } from './ConfirmDialog'

interface ReassignQualityOrderMerchandiserControlProps {
  qualityOrderId: string
  code: string
  projectId: string
  currentMerchandiserId: string | null
  currentMerchandiserName: string | null
  onChanged: () => Promise<void>
}

/**
 * ADR 0020 point 4: PMO/ADMIN fixes a Quality Order (and, transitively, its
 * Shipping - neither has an ownership column of its own) whose assigned
 * Merchandiser was deactivated after their Proto Work had already
 * completed, leaving ADR 0019's own Proto-Work-reset path with nothing to
 * catch it. Works at any status, including after `APPROVED` while
 * `Shipping` is still incomplete - unlike `AssignMerchandiserControl`, this
 * is a corrective fix, not a routine assignment, so there is no workload
 * count here.
 */
export function ReassignQualityOrderMerchandiserControl({
  qualityOrderId,
  code,
  projectId,
  currentMerchandiserId,
  currentMerchandiserName,
  onChanged,
}: ReassignQualityOrderMerchandiserControlProps) {
  const state = useAsync(() => fetchProjectMembers(projectId), projectId)
  const [merchandiserId, setMerchandiserId] = useState(currentMerchandiserId ?? '')
  const [confirming, setConfirming] = useState(false)

  const canSubmit = merchandiserId !== ''

  async function handleConfirm() {
    try {
      await reassignQualityOrderMerchandiser(qualityOrderId, { merchandiserId })
      setConfirming(false)
      await onChanged()
    } catch (err) {
      await onChanged()
      throw err
    }
  }

  return (
    <AsyncView state={state}>
      {(members) => {
        const merchandisers = members.filter((member) => member.user.role === 'MERCHANDISER' && member.user.isActive)
        if (merchandisers.length === 0) {
          return (
            <p className="muted">
              No active Merchandiser members on this Project yet.{' '}
              <Link to={`/projects/${projectId}`}>Add one on the Team page</Link>.
            </p>
          )
        }
        return (
          <div className="control">
            <h3>Reassign merchandiser</h3>
            <label>
              Merchandiser
              <select value={merchandiserId} onChange={(e) => setMerchandiserId(e.target.value)}>
                <option value="" disabled>
                  Select a merchandiser
                </option>
                {merchandisers.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.user.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" disabled={!canSubmit} onClick={() => setConfirming(true)}>
              Reassign
            </button>
            <ConfirmDialog
              open={confirming}
              title={`Reassign ${code} to ${merchandisers.find((m) => m.userId === merchandiserId)?.user.name ?? 'this merchandiser'}? This replaces the current assignment of ${currentMerchandiserName ?? 'the previous Merchandiser'}.`}
              confirmLabel="Reassign"
              onConfirm={handleConfirm}
              onCancel={() => setConfirming(false)}
            />
          </div>
        )
      }}
    </AsyncView>
  )
}
