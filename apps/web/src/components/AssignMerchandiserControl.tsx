import { useState } from 'react'
import { Link } from 'react-router'
import type { ProtoWork } from '@kyvera/shared-types'
import { fetchProjectMembers } from '../api/projects'
import { assignMerchandiser, fetchProtoWorkList } from '../api/protoWork'
import { useAsync } from '../hooks/useAsync'
import { AsyncView } from './AsyncView'
import { ConfirmDialog } from './ConfirmDialog'

interface AssignMerchandiserControlProps {
  protoWork: ProtoWork
  onChanged: () => Promise<void>
}

async function loadAssignData(projectId: string) {
  // `ASSIGNED` with no `projectId` filter - a Merchandiser's workload is a
  // system-wide question, not a per-Project one (the SOP's step 20 asks PMO
  // to consider it when picking who gets the next job). PMO/ADMIN are
  // see-all, so this really is every active assignment, not just this
  // Project's. `members` stays Project-scoped - only an existing member can
  // be assigned at all (see this component's own doc comment below).
  const [members, assigned] = await Promise.all([fetchProjectMembers(projectId), fetchProtoWorkList(undefined, 'ASSIGNED')])
  const workloadByMerchandiserId = new Map<string, number>()
  for (const assignedProtoWork of assigned) {
    if (!assignedProtoWork.assignedMerchandiserId) continue
    workloadByMerchandiserId.set(
      assignedProtoWork.assignedMerchandiserId,
      (workloadByMerchandiserId.get(assignedProtoWork.assignedMerchandiserId) ?? 0) + 1,
    )
  }
  return { members, workloadByMerchandiserId }
}

/**
 * PMO/ADMIN assigns, or - any time before completion - reassigns, a
 * MERCHANDISER member of the Proto Work's own Project (ADR 0015 step 20).
 * The picker is built from `GET /projects/:id/members` (open to anyone who
 * can see the Project, which PMO/ADMIN always can - ADR 0013) filtered to
 * active MERCHANDISER members - there's no dedicated candidates endpoint
 * for this the way the Project-member picker has one. Each option shows
 * that person's current active (`ASSIGNED`, not yet `COMPLETED`) Proto Work
 * count, so "considering workload" (the SOP's own phrase for this step)
 * means something concrete rather than a blind pick. If the Project has no
 * Merchandiser member at all, this links to the Team section to add one,
 * rather than assigning someone who isn't a member - see the ADR 0015 note
 * weighing that against auto-adding one as a side effect of assignment.
 */
export function AssignMerchandiserControl({ protoWork, onChanged }: AssignMerchandiserControlProps) {
  const state = useAsync(() => loadAssignData(protoWork.projectId), protoWork.projectId)
  const [merchandiserId, setMerchandiserId] = useState(protoWork.assignedMerchandiserId ?? '')
  const [confirming, setConfirming] = useState(false)

  const canSubmit = merchandiserId !== ''

  async function handleConfirm() {
    try {
      await assignMerchandiser(protoWork.id, { merchandiserId })
      setConfirming(false)
      await onChanged()
    } catch (err) {
      await onChanged()
      throw err
    }
  }

  return (
    <AsyncView state={state}>
      {({ members, workloadByMerchandiserId }) => {
        const merchandisers = members.filter((member) => member.user.role === 'MERCHANDISER' && member.user.isActive)
        if (merchandisers.length === 0) {
          return (
            <p className="muted">
              No active Merchandiser members on this Project yet.{' '}
              <Link to={`/projects/${protoWork.projectId}`}>Add one on the Team page</Link>.
            </p>
          )
        }
        return (
          <div className="control">
            <h3>{protoWork.assignedMerchandiserId ? 'Reassign merchandiser' : 'Assign merchandiser'}</h3>
            <label>
              Merchandiser
              <select value={merchandiserId} onChange={(e) => setMerchandiserId(e.target.value)}>
                <option value="" disabled>
                  Select a merchandiser
                </option>
                {merchandisers.map((member) => {
                  const activeCount = workloadByMerchandiserId.get(member.userId) ?? 0
                  return (
                    <option
                      key={member.userId}
                      value={member.userId}
                      title={`${activeCount} Proto Work${activeCount === 1 ? '' : 's'} in progress, across all Projects`}
                    >
                      {member.user.name} ({activeCount} in progress)
                    </option>
                  )
                })}
              </select>
            </label>
            {/* U6: "in progress" alone doesn't say what's being counted or
                over what scope - the SOP's own "considering workload and
                capacity" (step 20) means every Project, not just this one. */}
            <p className="muted">
              "In progress" is each Merchandiser's count of currently-uncompleted Proto Works across all Projects,
              not just this one.
            </p>
            <button type="button" disabled={!canSubmit} onClick={() => setConfirming(true)}>
              {protoWork.assignedMerchandiserId ? 'Reassign' : 'Assign'}
            </button>
            <ConfirmDialog
              open={confirming}
              title={
                protoWork.assignedMerchandiserId
                  ? `Reassign ${protoWork.code} to ${merchandisers.find((m) => m.userId === merchandiserId)?.user.name ?? 'this merchandiser'}? This replaces the current assignment of ${protoWork.assignedMerchandiser?.name}.`
                  : `Assign ${merchandisers.find((m) => m.userId === merchandiserId)?.user.name ?? 'this merchandiser'} to ${protoWork.code}?`
              }
              confirmLabel={protoWork.assignedMerchandiserId ? 'Reassign' : 'Assign'}
              onConfirm={handleConfirm}
              onCancel={() => setConfirming(false)}
            />
          </div>
        )
      }}
    </AsyncView>
  )
}
