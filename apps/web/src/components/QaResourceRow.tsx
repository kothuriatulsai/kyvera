import { useState } from 'react'
import type { QaResourceMaster } from '@kyvera/shared-types'
import { ApiError } from '../api/client'
import { deactivateQaResource, deleteQaResource, reactivateQaResource, updateQaResource } from '../api/qaResources'
import { ConfirmDialog } from './ConfirmDialog'

interface QaResourceRowProps {
  qaResource: QaResourceMaster
  onChanged: () => Promise<void>
}

/** One row of the QA Resources table (PMO/ADMIN-only): edit-in-place for
 * the contact fields, and deactivate/reactivate - deactivated, never
 * deleted, same shape as `ManufacturerRow` (ADR 0020 point 1, mirroring
 * ADR 0015 point 1). */
export function QaResourceRow({ qaResource, onChanged }: QaResourceRowProps) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(qaResource.name)
  const [contactName, setContactName] = useState(qaResource.contactName ?? '')
  const [contactEmail, setContactEmail] = useState(qaResource.contactEmail ?? '')
  const [contactPhone, setContactPhone] = useState(qaResource.contactPhone ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  function startEditing() {
    setName(qaResource.name)
    setContactName(qaResource.contactName ?? '')
    setContactEmail(qaResource.contactEmail ?? '')
    setContactPhone(qaResource.contactPhone ?? '')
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
      await updateQaResource(qaResource.id, {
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
      if (qaResource.isActive) {
        await deactivateQaResource(qaResource.id)
      } else {
        await reactivateQaResource(qaResource.id)
      }
      await onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    await deleteQaResource(qaResource.id)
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
      <td>{qaResource.name}</td>
      <td>{qaResource.contactName ?? '—'}</td>
      <td>{qaResource.contactEmail ?? '—'}</td>
      <td>{qaResource.contactPhone ?? '—'}</td>
      <td>{qaResource.isActive ? 'Active' : 'Inactive'}</td>
      <td className="actions">
        <button type="button" disabled={busy} onClick={startEditing}>
          Edit
        </button>
        <button type="button" disabled={busy} onClick={handleToggleActive}>
          {qaResource.isActive ? 'Deactivate' : 'Reactivate'}
        </button>
        {/* ADR 0020: `canDelete` is the API's own up-front check (never
            used on a Quality Order) - never offered speculatively. */}
        {qaResource.canDelete && (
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
          title={`Delete ${qaResource.name}? This can't be undone.`}
          confirmLabel="Delete"
          danger
          onConfirm={handleDelete}
          onCancel={() => setConfirmingDelete(false)}
        />
      </td>
    </tr>
  )
}
