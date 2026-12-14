import { useState } from 'react'
import type { ManufacturerMaster } from '@kyvera/shared-types'
import { ApiError } from '../api/client'
import {
  deactivateManufacturer,
  deleteManufacturer,
  reactivateManufacturer,
  updateManufacturer,
} from '../api/manufacturers'
import { ConfirmDialog } from './ConfirmDialog'

interface ManufacturerRowProps {
  manufacturer: ManufacturerMaster
  onChanged: () => Promise<void>
}

/** One row of the Manufacturers table (PMO/ADMIN-only): edit-in-place for
 * the contact fields, and deactivate/reactivate - deactivated, never
 * deleted, same as `User` (ADR 0015 point 1, mirroring ADR 0010/0011). */
export function ManufacturerRow({ manufacturer, onChanged }: ManufacturerRowProps) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(manufacturer.name)
  const [contactName, setContactName] = useState(manufacturer.contactName ?? '')
  const [contactEmail, setContactEmail] = useState(manufacturer.contactEmail ?? '')
  const [contactPhone, setContactPhone] = useState(manufacturer.contactPhone ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  function startEditing() {
    setName(manufacturer.name)
    setContactName(manufacturer.contactName ?? '')
    setContactEmail(manufacturer.contactEmail ?? '')
    setContactPhone(manufacturer.contactPhone ?? '')
    setError(null)
    setEditing(true)
  }

  const trimmedName = name.trim()
  const canSave = trimmedName !== '' && !busy

  async function handleSave() {
    if (!canSave) return
    setBusy(true)
    setError(null)
    try {
      await updateManufacturer(manufacturer.id, {
        name: trimmedName,
        contactName: contactName.trim(),
        contactEmail: contactEmail.trim(),
        contactPhone: contactPhone.trim(),
      })
      setEditing(false)
      await onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleToggleActive() {
    setBusy(true)
    setError(null)
    try {
      if (manufacturer.isActive) {
        await deactivateManufacturer(manufacturer.id)
      } else {
        await reactivateManufacturer(manufacturer.id)
      }
      await onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    await deleteManufacturer(manufacturer.id)
    setConfirmingDelete(false)
    await onChanged()
  }

  if (editing) {
    return (
      <tr>
        <td colSpan={6}>
          <div className="control">
            <label>
              Name
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              Contact name
              <input type="text" value={contactName} onChange={(e) => setContactName(e.target.value)} />
            </label>
            <label>
              Contact email
              <input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
            </label>
            <label>
              Contact phone
              <input type="text" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
            </label>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button type="button" disabled={!canSave} onClick={handleSave}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </td>
      </tr>
    )
  }

  return (
    <tr>
      <td>{manufacturer.name}</td>
      <td>{manufacturer.contactName ?? '—'}</td>
      <td>{manufacturer.contactEmail ?? '—'}</td>
      <td>{manufacturer.contactPhone ?? '—'}</td>
      <td>{manufacturer.isActive ? 'Active' : 'Inactive'}</td>
      <td className="actions">
        <button type="button" disabled={busy} onClick={startEditing}>
          Edit
        </button>
        <button type="button" disabled={busy} onClick={handleToggleActive}>
          {manufacturer.isActive ? 'Deactivate' : 'Reactivate'}
        </button>
        {/* ADR 0018 (D1, N6): `canDelete` is the API's own up-front check
            (never used on a Proto Request) - never offered speculatively. */}
        {manufacturer.canDelete && (
          <button type="button" disabled={busy} onClick={() => setConfirmingDelete(true)}>
            Delete
          </button>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <ConfirmDialog
          open={confirmingDelete}
          title={`Delete ${manufacturer.name}? This can't be undone.`}
          confirmLabel="Delete"
          danger
          onConfirm={handleDelete}
          onCancel={() => setConfirmingDelete(false)}
        />
      </td>
    </tr>
  )
}
