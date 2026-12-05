import { useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { confirmProtoRequest } from '../api/protoRequests'
import { earliestAllowedDeliveryDate, isPastOrPresentDeliveryDate } from '../lib/deliveryDate'

interface ConfirmProtoRequestControlProps {
  protoRequestId: string
  onChanged: () => Promise<void>
}

const MIN_DELIVERY_DATE = earliestAllowedDeliveryDate()

/** PMO/ADMIN confirms once a manufacturer and PO are both set (ADR 0015
 * step 19) - creates a Proto Work and releases it to the Work Queue. */
export function ConfirmProtoRequestControl({ protoRequestId, onChanged }: ConfirmProtoRequestControlProps) {
  const [agreedDeliveryDate, setAgreedDeliveryDate] = useState('')
  const [dateError, setDateError] = useState<string | null>(null)
  const [confirmationNote, setConfirmationNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canSubmit = agreedDeliveryDate !== '' && !submitting

  // U4: the API's own rejection is the one that actually matters - this is
  // just so a past date never gets as far as submitting at all.
  function handleDateChange(value: string) {
    if (value !== '' && isPastOrPresentDeliveryDate(value)) {
      setAgreedDeliveryDate('')
      setDateError('The agreed delivery date must be in the future.')
      return
    }
    setDateError(null)
    setAgreedDeliveryDate(value)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError(null)
    try {
      const trimmedNote = confirmationNote.trim()
      await confirmProtoRequest(protoRequestId, {
        agreedDeliveryDate,
        ...(trimmedNote !== '' ? { confirmationNote: trimmedNote } : {}),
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
    <form className="control" onSubmit={handleSubmit}>
      <h3>Confirm</h3>
      <p className="muted">Releases this Proto Request to the Work Queue as a new Proto Work.</p>
      <label>
        Agreed delivery date
        <input
          type="date"
          min={MIN_DELIVERY_DATE}
          value={agreedDeliveryDate}
          onChange={(e) => handleDateChange(e.target.value)}
        />
      </label>
      {dateError && (
        <p role="alert" className="error">
          {dateError}
        </p>
      )}
      <label>
        Confirmation note <span className="muted">(optional)</span>
        <textarea rows={2} value={confirmationNote} onChange={(e) => setConfirmationNote(e.target.value)} />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={!canSubmit}>
        {submitting ? 'Confirming…' : 'Confirm'}
      </button>
    </form>
  )
}
