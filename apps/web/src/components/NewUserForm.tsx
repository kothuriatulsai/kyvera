import { useState, type FormEvent } from 'react'
import { USER_ROLES, type UserRole } from '@kyvera/shared-types'
import { ApiError } from '../api/client'
import { createUser } from '../api/users'
import { USER_ROLE_LABELS } from '../lib/format'
import { TemporaryPasswordModal } from './TemporaryPasswordModal'

interface NewUserFormProps {
  /** The page just refetches the list; the created user's own data isn't needed here. */
  onCreated: () => void
}

/**
 * ADMIN-only: creates an account with a generated temporary password
 * (ADR 0010/0011 - there's no self-registration, and the admin never chooses
 * the password). N2: revealed once in its own modal (never inline in the
 * form), the same `TemporaryPasswordModal` the reset-password flow uses.
 */
export function NewUserForm({ onCreated }: NewUserFormProps) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<UserRole>('FINANCE')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reveal, setReveal] = useState<{ email: string; temporaryPassword: string } | null>(null)

  const trimmedName = name.trim()
  const trimmedEmail = email.trim()
  const canSubmit = trimmedName !== '' && trimmedEmail !== '' && !submitting

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError(null)
    try {
      const result = await createUser({ name: trimmedName, email: trimmedEmail, role })
      setReveal({ email: result.user.email, temporaryPassword: result.temporaryPassword })
      setName('')
      setEmail('')
      setRole('FINANCE')
      onCreated()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="control" onSubmit={handleSubmit}>
      <h3>New user</h3>
      <label>
        Name
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Email
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>
        Role
        <select value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
          {USER_ROLES.map((r) => (
            <option key={r} value={r}>
              {USER_ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={!canSubmit}>
        {submitting ? 'Creating…' : 'Create user'}
      </button>
      <TemporaryPasswordModal reveal={reveal} onClose={() => setReveal(null)} />
    </form>
  )
}
