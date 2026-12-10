import { useState } from 'react'
import { confirmProtoRequest } from '../api/protoRequests'
import { ConfirmDialog } from './ConfirmDialog'
import { earliestAllowedDeliveryDate, isPastOrPresentDeliveryDate } from '../lib/deliveryDate'
import { formatDate } from '../lib/format'

interface ConfirmProtoRequestControlProps {
  protoRequestId: string
  code: string
  onChanged: () => Promise<void>
}

const MIN_DELIVERY_DATE = earliestAllowedDeliveryDate()

/** PMO/ADMIN confirms once a manufacturer and PO are both set (ADR 0015
 * step 19) - creates a Proto Work and releases it to the Work Queue. */
export function ConfirmProtoRequestControl({ protoRequestId, code, onChanged }: ConfirmProtoRequestControlProps) {
  const [agreedDeliveryDate, setAgreedDeliveryDate] = useState('')
  const [dateError, setDateError] = useState<string | null>(null)
  const [confirmationNote, setConfirmationNote] = useState('')
  const [confirming, setConfirming] = useState(false)

  const canSubmit = agreedDeliveryDate !== ''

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

  async function handleConfirm() {
    const trimmedNote = confirmationNote.trim()
    try {
      await confirmProtoRequest(protoRequestId, {
        agreedDeliveryDate,
        ...(trimmedNote !== '' ? { confirmationNote: trimmedNote } : {}),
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
      <button type="button" disabled={!canSubmit} onClick={() => setConfirming(true)}>
        Confirm Proto Request
      </button>
      <ConfirmDialog
        open={confirming}
        title={`Confirm ${code}? This creates a Proto Work with an agreed delivery date of ${formatDate(agreedDeliveryDate)} and releases it to the Work Queue.`}
        confirmLabel="Confirm Proto Request"
        onConfirm={handleConfirm}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}
