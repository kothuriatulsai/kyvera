import { useState, type FormEvent } from 'react'
import type { ManufacturerMaster } from '@kyvera/shared-types'
import { fetchManufacturers } from '../api/manufacturers'
import { ApiError } from '../api/client'
import { assignManufacturer } from '../api/protoRequests'
import { useAsync } from '../hooks/useAsync'
import { AsyncView } from './AsyncView'

interface AssignManufacturerControlProps {
  protoRequestId: string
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
  current,
  currentCommercialNotes,
  onChanged,
}: AssignManufacturerControlProps) {
  const state = useAsync(() => fetchManufacturers())
  const [manufacturerId, setManufacturerId] = useState(current?.id ?? '')
  const [commercialNotes, setCommercialNotes] = useState(currentCommercialNotes ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canSubmit = manufacturerId !== '' && !submitting

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError(null)
    try {
      const trimmedNotes = commercialNotes.trim()
      await assignManufacturer(protoRequestId, {
        manufacturerId,
        ...(trimmedNotes !== '' ? { commercialNotes: trimmedNotes } : {}),
      })
      await onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
      await onChanged()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AsyncView state={state}>
      {(manufacturers: ManufacturerMaster[]) =>
        manufacturers.length === 0 ? (
          <p className="muted">No active manufacturers yet - add one on the Manufacturers page.</p>
        ) : (
          <form className="control" onSubmit={handleSubmit}>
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
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button type="submit" disabled={!canSubmit}>
              {submitting ? 'Saving…' : current ? 'Reassign' : 'Assign'}
            </button>
          </form>
        )
      }
    </AsyncView>
  )
}
