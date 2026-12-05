import { useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { createManufacturer } from '../api/manufacturers'

interface NewManufacturerFormProps {
  /** The page just refetches the list; the created manufacturer's own data isn't needed here. */
  onCreated: () => void
}

/** PMO/ADMIN-only (ADR 0015 point 1): adds a Manufacturer to the master
 * roster the assign-manufacturer picker on a Proto Request draws from. */
export function NewManufacturerForm({ onCreated }: NewManufacturerFormProps) {
  const [name, setName] = useState('')
  const [contactName, setContactName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const trimmedName = name.trim()
  const canSubmit = trimmedName !== '' && !submitting

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError(null)
    try {
      const trimmedContactName = contactName.trim()
      const trimmedContactEmail = contactEmail.trim()
      const trimmedContactPhone = contactPhone.trim()
      await createManufacturer({
        name: trimmedName,
        ...(trimmedContactName !== '' ? { contactName: trimmedContactName } : {}),
        ...(trimmedContactEmail !== '' ? { contactEmail: trimmedContactEmail } : {}),
        ...(trimmedContactPhone !== '' ? { contactPhone: trimmedContactPhone } : {}),
      })
      setName('')
      setContactName('')
      setContactEmail('')
      setContactPhone('')
      onCreated()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="control" onSubmit={handleSubmit}>
      <h3>New manufacturer</h3>
      <label>
        Name
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Contact name <span className="muted">(optional)</span>
        <input type="text" value={contactName} onChange={(e) => setContactName(e.target.value)} />
      </label>
      <label>
        Contact email <span className="muted">(optional)</span>
        <input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
      </label>
      <label>
        Contact phone <span className="muted">(optional)</span>
        <input type="text" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={!canSubmit}>
        {submitting ? 'Creating…' : 'Create manufacturer'}
      </button>
    </form>
  )
}
