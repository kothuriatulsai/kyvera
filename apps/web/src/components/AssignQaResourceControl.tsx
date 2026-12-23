import { useState } from 'react'
import type { QaResourceCandidate } from '@kyvera/shared-types'
import { fetchQaResourceCandidates } from '../api/qaResources'
import { assignQaResource } from '../api/qualityOrders'
import { useAsync } from '../hooks/useAsync'
import { AsyncView } from './AsyncView'
import { ConfirmDialog } from './ConfirmDialog'

interface AssignQaResourceControlProps {
  qualityOrderId: string
  code: string
  currentQaResourceId: string | null
  currentQaResourceName: string | null
  onChanged: () => Promise<void>
}

/**
 * The assigned Merchandiser assigns, or - any time before `SUBMITTED`/
 * `APPROVED` - reassigns, the 3rd-party QA resource (ADR 0020 step 25). The
 * picker is the narrow `/qa-resources/candidates` list (also open to
 * MERCHANDISER, unlike the PMO/ADMIN-only full roster) - active resources
 * only, same reasoning `AssignManufacturerControl`'s picker uses.
 */
export function AssignQaResourceControl({
  qualityOrderId,
  code,
  currentQaResourceId,
  currentQaResourceName,
  onChanged,
}: AssignQaResourceControlProps) {
  const state = useAsync(() => fetchQaResourceCandidates())
  const [qaResourceId, setQaResourceId] = useState(currentQaResourceId ?? '')
  const [confirming, setConfirming] = useState(false)

  const canSubmit = qaResourceId !== ''

  async function handleConfirm() {
    try {
      await assignQaResource(qualityOrderId, { qaResourceId })
      setConfirming(false)
      await onChanged()
    } catch (err) {
      await onChanged()
      throw err
    }
  }

  return (
    <AsyncView state={state}>
      {(candidates: QaResourceCandidate[]) => {
        const active = candidates.filter((candidate) => candidate.isActive)
        if (active.length === 0) {
          return <p className="muted">No active QA resources yet - add one on the QA Resources page.</p>
        }
        return (
          <div className="control">
            <h3>{currentQaResourceId ? 'Reassign QA resource' : 'Assign QA resource'}</h3>
            <label>
              QA resource
              <select value={qaResourceId} onChange={(e) => setQaResourceId(e.target.value)}>
                <option value="" disabled>
                  Select a QA resource
                </option>
                {active.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" disabled={!canSubmit} onClick={() => setConfirming(true)}>
              {currentQaResourceId ? 'Reassign' : 'Assign'}
            </button>
            <ConfirmDialog
              open={confirming}
              title={
                currentQaResourceId
                  ? `Reassign ${code}'s QA resource to ${active.find((c) => c.id === qaResourceId)?.name ?? 'this resource'}? This replaces the current assignment of ${currentQaResourceName}.`
                  : `Assign ${active.find((c) => c.id === qaResourceId)?.name ?? 'this resource'} as ${code}'s QA resource?`
              }
              confirmLabel={currentQaResourceId ? 'Reassign' : 'Assign'}
              onConfirm={handleConfirm}
              onCancel={() => setConfirming(false)}
            />
          </div>
        )
      }}
    </AsyncView>
  )
}
