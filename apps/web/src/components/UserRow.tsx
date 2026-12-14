import { useState } from 'react'
import { USER_ROLES, type ProjectMembership, type UserRole, type UserSummary } from '@kyvera/shared-types'
import { ApiError } from '../api/client'
import {
  changeUserRole,
  deactivateUser,
  deleteUser,
  fetchProjectsForUser,
  reactivateUser,
  resetPassword,
} from '../api/users'
import { useAuth } from '../auth/useAuth'
import { canDeleteUser } from '../lib/sopPermissions'
import { ConfirmDialog } from './ConfirmDialog'
import { formatDate, USER_ROLE_LABELS } from '../lib/format'
import { Popover } from './Popover'
import { TemporaryPasswordModal } from './TemporaryPasswordModal'

interface UserRowProps {
  user: UserSummary
  onChanged: () => Promise<void>
}

/** One row of the Users table, with its role/active/password controls. Every
 * action is admin-only server-side; this just gives the admin something to click. */
export function UserRow({ user, onChanged }: UserRowProps) {
  const { session } = useAuth()
  const isSelf = session?.user.id === user.id
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [pendingRole, setPendingRole] = useState<UserRole>(user.role)
  const [confirmingRole, setConfirmingRole] = useState(false)
  // Keeps the select in sync if this row's role changed some other way
  // (another admin, a different tab) while this one wasn't mid-edit -
  // adjusted during render rather than in an effect, per React's own
  // guidance for "reset state when a prop changes".
  const [lastSeenRole, setLastSeenRole] = useState(user.role)
  if (user.role !== lastSeenRole) {
    setLastSeenRole(user.role)
    setPendingRole(user.role)
  }

  const [confirmingReset, setConfirmingReset] = useState(false)
  const [passwordReveal, setPasswordReveal] = useState<{ email: string; temporaryPassword: string } | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const [projectsOpen, setProjectsOpen] = useState(false)
  const [projects, setProjects] = useState<ProjectMembership[] | null>(null)
  const [projectsError, setProjectsError] = useState<string | null>(null)

  // Closing always drops the cached list, so reopening always refetches -
  // another admin could have changed this user's memberships meanwhile.
  function handleProjectsOpenChange(nextOpen: boolean) {
    setProjectsOpen(nextOpen)
    if (!nextOpen) setProjects(null)
  }

  function handleToggleProjects() {
    const opening = !projectsOpen
    handleProjectsOpenChange(opening)
    if (opening) {
      setProjectsError(null)
      fetchProjectsForUser(user.id)
        .then(setProjects)
        .catch((err: unknown) => {
          setProjectsError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
        })
    }
  }

  async function run(action: () => Promise<UserSummary>) {
    setBusy(true)
    setError(null)
    try {
      await action()
      await onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmRoleChange() {
    await run(() => changeUserRole(user.id, { role: pendingRole }))
    setConfirmingRole(false)
  }

  // N2: reset-password UX fix - a ConfirmDialog first (each click silently
  // generated a fresh password and invalidated the previous one, which was
  // correct but surprising if an admin hadn't copied it yet), then the new
  // password is revealed exactly once in its own modal, never inline here.
  async function handleConfirmReset() {
    const result = await resetPassword(user.id)
    setConfirmingReset(false)
    setPasswordReveal({ email: user.email, temporaryPassword: result.temporaryPassword })
    await onChanged()
  }

  async function handleDelete() {
    await deleteUser(user.id)
    setConfirmingDelete(false)
    await onChanged()
  }

  const showDelete = Boolean(session && canDeleteUser(session.user.role, user))

  return (
    <tr>
      <td>{user.name}</td>
      <td>{user.email}</td>
      <td>
        <span className="role-control">
          <select
            value={pendingRole}
            disabled={busy}
            onChange={(e) => setPendingRole(e.target.value as UserRole)}
          >
            {USER_ROLES.map((role) => (
              <option key={role} value={role}>
                {USER_ROLE_LABELS[role]}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || pendingRole === user.role}
            onClick={() => setConfirmingRole(true)}
          >
            Change
          </button>
        </span>
        {confirmingRole && (
          <span className="control">
            <p>
              Change {user.name}&rsquo;s role to {USER_ROLE_LABELS[pendingRole]}?
            </p>
            <button type="button" disabled={busy} onClick={handleConfirmRoleChange}>
              Confirm
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmingRole(false)
                setPendingRole(user.role)
              }}
            >
              Cancel
            </button>
          </span>
        )}
      </td>
      <td>
        {user.isActive ? (user.mustChangePassword ? 'Awaiting first login' : 'Active') : 'Inactive'}
      </td>
      <td>{formatDate(user.createdAt)}</td>
      <td className="user-actions">
        {/* N1: a shared floating popover (see components/Popover.tsx),
            anchored under this row's own button - not a block pushed into
            normal flow, and not shared with any other row's trigger. */}
        <Popover
          label="Projects"
          open={projectsOpen}
          onToggle={handleToggleProjects}
          onOpenChange={handleProjectsOpenChange}
          panelLabel={`${user.name}'s projects`}
        >
          <div className="popover-panel-scroll">
            {projectsError ? (
              <p role="alert" className="error">
                {projectsError}
              </p>
            ) : projects === null ? (
              <p className="muted">Loading…</p>
            ) : projects.length === 0 ? (
              <p className="muted">No projects</p>
            ) : (
              <ul>
                {projects.map((membership) => (
                  <li key={membership.id}>{membership.project.code}</li>
                ))}
              </ul>
            )}
          </div>
        </Popover>
        {/* Hidden for the signed-in admin's own row, same as self-deactivation:
            they change their own password via /account instead, which keeps
            their session alive (N3) rather than signing them out everywhere. */}
        {!isSelf && (
          <button type="button" disabled={busy} onClick={() => setConfirmingReset(true)}>
            Reset password
          </button>
        )}
        {user.isActive ? (
          <button type="button" disabled={busy} onClick={() => run(() => deactivateUser(user.id))}>
            Deactivate
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={() => run(() => reactivateUser(user.id))}>
            Reactivate
          </button>
        )}
        {/* ADR 0018 (D1, N4): `canDelete` is the API's own up-front check
            (zero rows across every history-bearing relation) - never offered
            speculatively. */}
        {showDelete && (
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
          open={confirmingReset}
          title={`Reset password for ${user.name}? Their current or temporary password will stop working and they'll be signed out everywhere.`}
          confirmLabel="Reset password"
          onConfirm={handleConfirmReset}
          onCancel={() => setConfirmingReset(false)}
        />
        <TemporaryPasswordModal reveal={passwordReveal} onClose={() => setPasswordReveal(null)} />
        <ConfirmDialog
          open={confirmingDelete}
          title={`Delete ${user.name}? This can't be undone.`}
          confirmLabel="Delete"
          danger
          onConfirm={handleDelete}
          onCancel={() => setConfirmingDelete(false)}
        />
      </td>
    </tr>
  )
}
