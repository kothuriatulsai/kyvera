import { useState } from 'react'
import type { ManufacturerMaster } from '@kyvera/shared-types'
import { fetchManufacturers } from '../api/manufacturers'
import { assignManufacturer } from '../api/protoRequests'
import { useAsync } from '../hooks/useAsync'
import { AsyncView } from './AsyncView'
import { ConfirmDialog } from './ConfirmDialog'

interface AssignManufacturerControlProps {
  protoRequestId: string
  code: string
  /** Null before the first assignment - controls the "Assign"/"Reassign" wording. */
  current: ManufacturerMaster | null
  currentCommercialNotes: string | null
  onChanged: () => Promise<void>
}

/**
 * PMO/ADMIN assigns, or - any time before confirmation - reassigns, the
 * manufacturer (ADR 0015 steps 15-16). The picker only lists *active*
 * manufacturers (`fetchManufacturers()`'s default, no `includeInactive`) -
 * the API itself 400s an inactive one, so there's no reason to offer it.
 * Pre-fills the current manufacturer/notes when reassigning, so touching up
 * a commercial note doesn't require re-picking from scratch.
 */
export function AssignManufacturerControl({
  protoRequestId,
  code,
  current,
  currentCommercialNotes,
  onChanged,
}: AssignManufacturerControlProps) {
  const state = useAsync(() => fetchManufacturers())
  const [manufacturerId, setManufacturerId] = useState(current?.id ?? '')
  const [commercialNotes, setCommercialNotes] = useState(currentCommercialNotes ?? '')
  const [confirming, setConfirming] = useState(false)

  const canSubmit = manufacturerId !== ''

  async function handleConfirm() {
    const trimmedNotes = commercialNotes.trim()
    try {
      await assignManufacturer(protoRequestId, {
        manufacturerId,
        ...(trimmedNotes !== '' ? { commercialNotes: trimmedNotes } : {}),
      })
      setConfirming(false)
      await onChanged()
    } catch (err) {
      await onChanged()
      throw err
    }
  }

  return (
    <AsyncView state={state}>
      {(manufacturers: ManufacturerMaster[]) =>
        manufacturers.length === 0 ? (
          <p className="muted">No active manufacturers yet - add one on the Manufacturers page.</p>
        ) : (
          <div className="control">
            <h3>{current ? 'Reassign manufacturer' : 'Assign manufacturer'}</h3>
            <label>
              Manufacturer
              <select value={manufacturerId} onChange={(e) => setManufacturerId(e.target.value)}>
                <option value="" disabled>
                  Select a manufacturer
                </option>
                {manufacturers.map((manufacturer) => (
                  <option key={manufacturer.id} value={manufacturer.id}>
                    {manufacturer.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Commercial notes <span className="muted">(optional)</span>
              <textarea rows={2} value={commercialNotes} onChange={(e) => setCommercialNotes(e.target.value)} />
            </label>
            <button type="button" disabled={!canSubmit} onClick={() => setConfirming(true)}>
              {current ? 'Reassign' : 'Assign'}
            </button>
            <ConfirmDialog
              open={confirming}
              title={
                current
                  ? `Reassign ${code}'s manufacturer to ${manufacturers.find((m) => m.id === manufacturerId)?.name ?? 'this manufacturer'}? This replaces the current assignment of ${current.name}.`
                  : `Assign ${manufacturers.find((m) => m.id === manufacturerId)?.name ?? 'this manufacturer'} as ${code}'s manufacturer?`
              }
              confirmLabel={current ? 'Reassign' : 'Assign'}
              onConfirm={handleConfirm}
              onCancel={() => setConfirming(false)}
            />
          </div>
        )
      }
    </AsyncView>
  )
}
