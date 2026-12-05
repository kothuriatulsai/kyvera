import { useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { addDeliveryConfirmation } from '../api/protoWork'
import { earliestAllowedDeliveryDate, isPastOrPresentDeliveryDate } from '../lib/deliveryDate'

interface DeliveryConfirmationControlProps {
  protoWorkId: string
  onChanged: () => Promise<void>
}

const MIN_DELIVERY_DATE = earliestAllowedDeliveryDate()

/** The assigned MERCHANDISER's periodic delivery-date reconfirmation (ADR
 * 0015 step 22, no ADMIN carve-in - revised 2026-11-10) - current state +
 * an append-only history, which the parent page renders above this form. */
export function DeliveryConfirmationControl({ protoWorkId, onChanged }: DeliveryConfirmationControlProps) {
  const [deliveryDate, setDeliveryDate] = useState('')
  const [dateError, setDateError] = useState<string | null>(null)
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canSubmit = deliveryDate !== '' && !submitting

  // U4: the API's own rejection is the one that actually matters - this is
  // just so a past date never gets as far as submitting at all.
  function handleDateChange(value: string) {
    if (value !== '' && isPastOrPresentDeliveryDate(value)) {
      setDeliveryDate('')
      setDateError('The delivery date must be in the future.')
      return
    }
    setDateError(null)
    setDeliveryDate(value)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError(null)
    try {
      const trimmedNotes = notes.trim()
      await addDeliveryConfirmation(protoWorkId, {
        deliveryDate,
        ...(trimmedNotes !== '' ? { notes: trimmedNotes } : {}),
      })
      setDeliveryDate('')
      setNotes('')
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
      <h3>Reconfirm delivery date</h3>
      <label>
        Delivery date
        <input
          type="date"
          min={MIN_DELIVERY_DATE}
          value={deliveryDate}
          onChange={(e) => handleDateChange(e.target.value)}
        />
      </label>
      {dateError && (
        <p role="alert" className="error">
          {dateError}
        </p>
      )}
      <label>
        Notes <span className="muted">(optional)</span>
        <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={!canSubmit}>
        {submitting ? 'Saving…' : 'Reconfirm'}
      </button>
    </form>
  )
}
