import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { ApiError } from '../api/client'
import { useAuth } from '../auth/useAuth'

/**
 * Any logged-in user's own account page: profile summary and a change-
 * password form (ADR 0011). The one screen reachable even while
 * `mustChangePassword` is set - see RequireAuth - so it also carries that
 * notice when it applies.
 *
 * N3: a successful change keeps this session signed in (every *other*
 * session for this account is revoked, same security goal as before) -
 * shows a confirmation instead of bouncing back to the login page, and
 * continues to My Tasks only when this was the forced first-login change
 * (an ordinary change from an already-settled Account page just stays put).
 */
export function AccountPage() {
  const { session, changePassword } = useAuth()
  const navigate = useNavigate()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  if (!session) return null
  const { user } = session
  const canSubmit = currentPassword !== '' && newPassword !== '' && !submitting

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError(null)
    setSuccess(false)
    try {
      const wasForcedChange = user.mustChangePassword
      await changePassword(currentPassword, newPassword)
      setCurrentPassword('')
      setNewPassword('')
      setSuccess(true)
      if (wasForcedChange) {
        navigate('/', { replace: true })
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section>
      <h1>My account</h1>

      <dl className="facts">
        <div>
          <dt>Name</dt>
          <dd>{user.name}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>{user.email}</dd>
        </div>
        <div>
          <dt>Role</dt>
          <dd>{user.role}</dd>
        </div>
      </dl>

      {user.mustChangePassword && (
        <p className="notice">
          An admin reset your password. You must set a new one before you can do anything else.
        </p>
      )}

      <form className="control" onSubmit={handleSubmit}>
        <h3>Change password</h3>
        <label>
          Current password
          <input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </label>
        <label>
          New password
          <input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </label>
        {success && <p className="notice">Password updated.</p>}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" disabled={!canSubmit}>
          {submitting ? 'Changing…' : 'Change password'}
        </button>
      </form>
    </section>
  )
}
