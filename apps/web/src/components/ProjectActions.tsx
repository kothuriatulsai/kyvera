import { useState } from 'react'
import type { Project } from '@kyvera/shared-types'
import { cancelProject, deleteProject, reopenProject } from '../api/projects'
import { useAuth } from '../auth/useAuth'
import { canCancelProject, canDeleteProject, canReopenProject } from '../lib/sopPermissions'
import { ConfirmDialog } from './ConfirmDialog'

interface ProjectActionsProps {
  project: Project
  /** Reload the page's data after cancelling or reopening. */
  onChanged: () => Promise<void>
  /** The Project is gone - navigate away. */
  onDeleted: () => void
}

/**
 * ADR 0018 (D1): Cancel/Reopen/Delete, each behind its own
 * `sopPermissions.ts` predicate and its own `ConfirmDialog` - same shape as
 * `TechPackActions`. Renders nothing at all if none apply, so a role with no
 * Project actions (FINANCE, say) sees no empty "Actions" heading.
 */
export function ProjectActions({ project, onChanged, onDeleted }: ProjectActionsProps) {
  const { session } = useAuth()
  const [reason, setReason] = useState('')
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const [confirmingReopen, setConfirmingReopen] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  if (!session) return null
  const role = session.user.role

  const showCancel = canCancelProject(role, project)
  const showReopen = canReopenProject(role, project)
  const showDelete = canDeleteProject(role, project)

  if (!showCancel && !showReopen && !showDelete) return null

  const trimmedReason = reason.trim()

  async function handleCancel() {
    await cancelProject(project.id, { reason: trimmedReason })
    setConfirmingCancel(false)
    await onChanged()
  }

  async function handleReopen() {
    await reopenProject(project.id, { reason: trimmedReason })
    setConfirmingReopen(false)
    await onChanged()
  }

  async function handleDelete() {
    await deleteProject(project.id)
    onDeleted()
  }

  return (
    <section className="actions-panel" aria-labelledby="project-actions-heading">
      <h2 id="project-actions-heading">Actions</h2>

      {showCancel && (
        <button
          type="button"
          onClick={() => {
            setReason('')
            setConfirmingCancel(true)
          }}
        >
          Cancel project
        </button>
      )}
      {showReopen && (
        <button
          type="button"
          onClick={() => {
            setReason('')
            setConfirmingReopen(true)
          }}
        >
          Reopen project
        </button>
      )}
      {showDelete && (
        <button type="button" onClick={() => setConfirmingDelete(true)}>
          Delete project
        </button>
      )}

      <ConfirmDialog
        open={confirmingCancel}
        title={`Cancel ${project.code}? Every member is notified, and no further changes can be made until it's reopened.`}
        confirmLabel="Cancel project"
        danger
        confirmDisabled={trimmedReason === ''}
        onConfirm={handleCancel}
        onCancel={() => setConfirmingCancel(false)}
      >
        <label>
          Reason
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmingReopen}
        title={`Reopen ${project.code}? It becomes active again and every member is notified.`}
        confirmLabel="Reopen project"
        confirmDisabled={trimmedReason === ''}
        onConfirm={handleReopen}
        onCancel={() => setConfirmingReopen(false)}
      >
        <label>
          Reason
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmingDelete}
        title={`Delete ${project.code}? It has no Tech Packs yet. This can't be undone.`}
        confirmLabel="Delete"
        danger
        onConfirm={handleDelete}
        onCancel={() => setConfirmingDelete(false)}
      />
    </section>
  )
}
