import { useState, type FormEvent } from 'react'
import type { Project } from '@kyvera/shared-types'
import { ApiError } from '../api/client'
import { createProject } from '../api/projects'
import { fetchUsers } from '../api/users'
import { useAuth } from '../auth/useAuth'
import { useAsync } from '../hooks/useAsync'
import { AsyncView } from './AsyncView'

interface NewProjectFormProps {
  /** Called with the created Project. The page decides what to do next. */
  onCreated: (project: Project) => void
}

/** Stage 1: PMO or ADMIN starts a new Project. Shown only to those roles - see lib/sopPermissions.ts.
 * ADR 0017: a Project should never start coordinated by nobody - an ADMIN
 * creator must name an initial PMO (added as a member alongside them); a
 * PMO creator needs no picker, since they're already that Project's first
 * PMO member via the existing creator auto-add. */
export function NewProjectForm({ onCreated }: NewProjectFormProps) {
  const { session } = useAuth()
  const isAdmin = session?.user.role === 'ADMIN'
  // Reuses the existing ADMIN-only /users endpoint (ADR 0011) rather than a
  // new one. Only actually fetches for an ADMIN - a PMO creator never sees
  // the picker at all, so there's no reason to hit an endpoint that would
  // 403 for them anyway.
  const usersState = useAsync(() => (isAdmin ? fetchUsers() : Promise.resolve([])), isAdmin ? 'admin' : 'pmo')

  const [name, setName] = useState('')
  const [productName, setProductName] = useState('')
  const [productCategory, setProductCategory] = useState('')
  const [pmoUserId, setPmoUserId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const trimmedName = name.trim()
  const trimmedProductName = productName.trim()
  const canSubmit =
    trimmedName !== '' && trimmedProductName !== '' && (!isAdmin || pmoUserId !== '') && !submitting

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError(null)
    try {
      const trimmedCategory = productCategory.trim()
      const project = await createProject({
        name: trimmedName,
        productName: trimmedProductName,
        ...(trimmedCategory !== '' ? { productCategory: trimmedCategory } : {}),
        ...(isAdmin ? { pmoUserId } : {}),
      })
      onCreated(project)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
      setSubmitting(false)
    }
  }

  return (
    <form className="control" onSubmit={handleSubmit}>
      <h3>New project</h3>
      <label>
        Name
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Product
        <input type="text" value={productName} onChange={(e) => setProductName(e.target.value)} />
      </label>
      <label>
        Category <span className="muted">(optional)</span>
        <input type="text" value={productCategory} onChange={(e) => setProductCategory(e.target.value)} />
      </label>
      {isAdmin && (
        <AsyncView state={usersState}>
          {(users) => {
            const pmos = users.filter((u) => u.role === 'PMO' && u.isActive)
            return (
              <label>
                Initial PMO
                {pmos.length === 0 ? (
                  <p className="muted">No active PMO users yet - create one on the Users page first.</p>
                ) : (
                  <select value={pmoUserId} onChange={(e) => setPmoUserId(e.target.value)}>
                    <option value="" disabled>
                      Select a PMO
                    </option>
                    {pmos.map((pmo) => (
                      <option key={pmo.id} value={pmo.id}>
                        {pmo.name}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            )
          }}
        </AsyncView>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={!canSubmit}>
        {submitting ? 'Creating…' : 'Create project'}
      </button>
    </form>
  )
}
