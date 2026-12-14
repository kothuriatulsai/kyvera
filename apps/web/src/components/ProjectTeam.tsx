import { useState } from 'react'
import { Link } from 'react-router'
import type { ProjectMember, UserSummary } from '@kyvera/shared-types'
import { ApiError } from '../api/client'
import { addProjectMember, fetchMembershipCandidates, fetchProjectMembers, removeProjectMember } from '../api/projects'
import { useAsyncWithReload } from '../hooks/useAsync'
import { canBeRemovedFromProject } from '../lib/sopPermissions'
import { AsyncView } from './AsyncView'

interface ProjectTeamProps {
  projectId: string
  /** PMO/ADMIN only - see lib/sopPermissions.ts's `canManageMembers`. */
  canManage: boolean
}

/** Layer A of ADR 0013, shown on a Project's detail page: who is a member
 * (visible to anyone who can see the Project at all), and - for PMO/ADMIN -
 * controls to add or remove one. */
export function ProjectTeam({ projectId, canManage }: ProjectTeamProps) {
  const { state, reload } = useAsyncWithReload(() => fetchProjectMembers(projectId), projectId)

  return (
    <section>
      <h2>Team</h2>
      <AsyncView state={state}>
        {(members) =>
          members.length === 0 ? (
            <p className="muted">No members yet.</p>
          ) : (
            <ul>
              {members.map((member) => (
                <MemberRow
                  key={member.id}
                  projectId={projectId}
                  member={member}
                  // ADR 0017: the last active PMO member can't be removed -
                  // computed from the list already fetched above, rather
                  // than a separate request just to count PMOs.
                  activePmoCount={members.filter((m) => m.user.role === 'PMO' && m.user.isActive).length}
                  canManage={canManage}
                  onChanged={reload}
                />
              ))}
            </ul>
          )
        }
      </AsyncView>
      {canManage && <AddMemberControl projectId={projectId} onAdded={reload} />}
    </section>
  )
}

function MemberRow({
  projectId,
  member,
  activePmoCount,
  canManage,
  onChanged,
}: {
  projectId: string
  member: ProjectMember
  activePmoCount: number
  canManage: boolean
  onChanged: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // ADR 0019 (N8): present only when the block was a structured one (the
  // last active PRODUCT_DESIGNER/ENGINEERING on this Project, or the
  // assigned Merchandiser on an uncompleted Proto Work) - unlike PMO
  // (`isLastActivePmo`, precomputed client-side from the already-fetched
  // member list), these conditions depend on Tech Pack/Proto Work state
  // this component doesn't have, so they're only known once the server
  // actually refuses - same "explain on failure" pattern N7 already used
  // here before this ADR.
  const [blockedProtoWorks, setBlockedProtoWorks] = useState<{ id: string; code: string }[] | null>(null)

  const isLastActivePmo = member.user.role === 'PMO' && member.user.isActive && activePmoCount <= 1

  async function handleRemove() {
    setBusy(true)
    setError(null)
    setBlockedProtoWorks(null)
    try {
      await removeProjectMember(projectId, member.userId)
      await onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
      if (err instanceof ApiError && err.protoWorks && err.protoWorks.length > 0) {
        setBlockedProtoWorks(err.protoWorks)
      }
      setBusy(false)
    }
  }

  return (
    <li>
      {member.user.name} <span className="muted">({member.user.role.toLowerCase()})</span>
      {canManage && canBeRemovedFromProject(member.user.role) && (
        <>
          {' '}
          <button type="button" disabled={busy || isLastActivePmo} onClick={handleRemove}>
            Remove
          </button>
          {isLastActivePmo && (
            <span className="muted"> The only PMO on this Project - add another PMO first.</span>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {blockedProtoWorks && (
        <ul>
          {blockedProtoWorks.map((protoWork) => (
            <li key={protoWork.id}>
              <Link to={`/proto-work/${protoWork.id}`}>{protoWork.code}</Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function AddMemberControl({ projectId, onAdded }: { projectId: string; onAdded: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [candidates, setCandidates] = useState<UserSummary[] | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleOpen() {
    setOpen(true)
    setError(null)
    try {
      const result = await fetchMembershipCandidates(projectId)
      setCandidates(result)
      setSelectedId(result[0]?.id ?? '')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    }
  }

  async function handleAdd() {
    if (!selectedId) return
    setBusy(true)
    setError(null)
    try {
      await addProjectMember(projectId, { userId: selectedId })
      await onAdded()
      setOpen(false)
      setCandidates(null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={handleOpen}>
        Add a member
      </button>
    )
  }

  return (
    <div className="control">
      <h3>Add a member</h3>
      {candidates === null ? (
        <p className="muted">Loading…</p>
      ) : candidates.length === 0 ? (
        <p className="muted">No eligible users to add.</p>
      ) : (
        <>
          <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
            {candidates.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name} ({user.role.toLowerCase()})
              </option>
            ))}
          </select>
          <button type="button" disabled={busy} onClick={handleAdd}>
            {busy ? 'Adding…' : 'Add'}
          </button>
        </>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setOpen(false)
          setCandidates(null)
        }}
      >
        Cancel
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  )
}
