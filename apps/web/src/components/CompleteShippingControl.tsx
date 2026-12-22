import { useState } from 'react'
import { completeShipping } from '../api/shipping'
import { earliestAllowedDeliveryDate, isPastOrPresentDeliveryDate } from '../lib/deliveryDate'
import { ConfirmDialog } from './ConfirmDialog'

interface CompleteShippingControlProps {
  shippingId: string
  code: string
  onChanged: () => Promise<void>
}

const MIN_DATE = earliestAllowedDeliveryDate()

/** Step 29 (ADR 0020): the assigned Merchandiser sets courier/tracking/
 * expected delivery date together, in one call. "Completed" means exactly
 * this data entry - not that the sample has been received (point 7;
 * receiving/reviewing it is Slice D's Stage 7, Sample Review). */
export function CompleteShippingControl({ shippingId, code, onChanged }: CompleteShippingControlProps) {
  const [courier, setCourier] = useState('')
  const [trackingNumber, setTrackingNumber] = useState('')
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('')
  const [dateError, setDateError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  const canSubmit = courier.trim() !== '' && trackingNumber.trim() !== '' && expectedDeliveryDate !== ''

  function handleDateChange(value: string) {
    if (value !== '' && isPastOrPresentDeliveryDate(value)) {
      setExpectedDeliveryDate('')
      setDateError('The expected delivery date must be in the future.')
      return
    }
    setDateError(null)
    setExpectedDeliveryDate(value)
  }

  async function handleConfirm() {
    try {
      await completeShipping(shippingId, {
        courier: courier.trim(),
        trackingNumber: trackingNumber.trim(),
        expectedDeliveryDate,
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
      <h3>Complete shipping</h3>
      <label>
        Courier
        <input type="text" value={courier} onChange={(e) => setCourier(e.target.value)} />
      </label>
      <label>
        Tracking number
        <input type="text" value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} />
      </label>
      <label>
        Expected delivery date
        <input
          type="date"
          min={MIN_DATE}
          value={expectedDeliveryDate}
          onChange={(e) => handleDateChange(e.target.value)}
        />
      </label>
      {dateError && (
        <p role="alert" className="error">
          {dateError}
        </p>
      )}
      <button type="button" disabled={!canSubmit} onClick={() => setConfirming(true)}>
        Complete shipping
      </button>
      <ConfirmDialog
        open={confirming}
        title={`Mark ${code} complete with courier ${courier} and tracking ${trackingNumber}? Can't be undone.`}
        confirmLabel="Complete shipping"
        onConfirm={handleConfirm}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}
