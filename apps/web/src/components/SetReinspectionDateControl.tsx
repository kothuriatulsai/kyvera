import { useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { setReinspectionDate } from '../api/qualityOrders'
import { earliestAllowedDeliveryDate, isPastOrPresentDeliveryDate } from '../lib/deliveryDate'

interface SetReinspectionDateControlProps {
  qualityOrderId: string
  onChanged: () => Promise<void>
}

const MIN_DATE = earliestAllowedDeliveryDate()

/** Rework (ADR 0020 point 2b, SOP silent): the assigned Merchandiser's own
 * expected re-inspection date, settable/updatable while `REWORK` - reuses
 * the same business-timezone future-date rule as every other delivery-date
 * field (ADR 0015 U4). */
export function SetReinspectionDateControl({ qualityOrderId, onChanged }: SetReinspectionDateControlProps) {
  const [date, setDate] = useState('')
  const [dateError, setDateError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canSubmit = date !== '' && !submitting

  function handleDateChange(value: string) {
    if (value !== '' && isPastOrPresentDeliveryDate(value)) {
      setDate('')
      setDateError('The re-inspection date must be in the future.')
      return
    }
    setDateError(null)
    setDate(value)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError(null)
    try {
      await setReinspectionDate(qualityOrderId, { reinspectionDate: date })
      setDate('')
      await onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
      await onChanged()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="control" onSubmit={handleSubmit}>
      <h3>Expected re-inspection date</h3>
      <label>
        Re-inspection date
        <input type="date" min={MIN_DATE} value={date} onChange={(e) => handleDateChange(e.target.value)} />
      </label>
      {dateError && (
        <p role="alert" className="error">
          {dateError}
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={!canSubmit}>
        {submitting ? 'Saving…' : 'Save date'}
      </button>
    </form>
  )
}
