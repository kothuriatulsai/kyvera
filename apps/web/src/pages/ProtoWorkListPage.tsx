import { useState } from 'react'
import { Link } from 'react-router'
import { PROTO_WORK_STATUSES, type ProtoWorkStatus, type UserRole } from '@kyvera/shared-types'
import { fetchProtoWorkList } from '../api/protoWork'
import { AsyncView } from '../components/AsyncView'
import { AssignMerchandiserControl } from '../components/AssignMerchandiserControl'
import { useAuth } from '../auth/useAuth'
import { useAsyncWithReload } from '../hooks/useAsync'
import { formatDate } from '../lib/format'
import { canAssignMerchandiser } from '../lib/sopPermissions'

const TAB_LABELS: Record<ProtoWorkStatus, string> = {
  QUEUED: 'Queued',
  ASSIGNED: 'In progress',
  COMPLETED: 'Completed',
}

// U5: "nothing here" previously meant five different things depending on
// tab/role/filter, with one copy for all of them. PMO/ADMIN are the only
// roles who can actually do anything about an empty Queued tab (confirming
// a Proto Request), so only they get told how one gets here; everyone else
// just gets a neutral description, same as the other two tabs.
function tabEmptyMessage(tab: ProtoWorkStatus, role: UserRole | undefined): string {
  switch (tab) {
    case 'QUEUED':
      return role === 'PMO' || role === 'ADMIN'
        ? 'Nothing waiting. Proto Works appear here after PMO confirms a Proto Request.'
        : 'Nothing waiting in the queue right now.'
    case 'ASSIGNED':
      return 'No Proto Work is currently assigned to a Merchandiser.'
    case 'COMPLETED':
      return 'No Proto Work has been completed yet.'
  }
}

// U5: distinct from tabEmptyMessage above - this is "there's stuff in this
// tab, just none of it is yours", which a Merchandiser with "Mine" on
// needs to be able to tell apart from "this tab is empty for everyone."
function mineEmptyMessage(tab: ProtoWorkStatus): string {
  switch (tab) {
    case 'QUEUED':
      return "Nothing here is yours - queued work has no assignee yet, so this filter never matches here."
    case 'ASSIGNED':
      return "Nothing assigned to you right now, though other Merchandisers have work in progress."
    case 'COMPLETED':
      return "You haven't completed anything yet, though others have."
  }
}

/**
 * ADR 0015, Stage 5: the Work Queue. Tabbed by status (`QUEUED` is the
 * literal "queue" the SOP names; `ASSIGNED`/`COMPLETED` are here too so
 * PMO/a Merchandiser can see the whole lifecycle in one place, not just the
 * unassigned slice) - reads are layer A only (point 9), same as every
 * other SOP list, so this isn't a PMO-only *page*. A Merchandiser gets a
 * "Mine" toggle, filtering to work assigned to them specifically (client
 * side - the server already scopes what they can see at all to their own
 * Project memberships).
 */
export function ProtoWorkListPage() {
  const { session } = useAuth()
  const [tab, setTab] = useState<ProtoWorkStatus>('QUEUED')
  const [mineOnly, setMineOnly] = useState(false)
  const { state, reload } = useAsyncWithReload(() => fetchProtoWorkList(undefined, tab), tab)
  // Every row in a given tab shares the same status, so whether assigning
  // applies at all is a per-tab question, not a per-row one (unlike row
  // data such as who's currently assigned).
  const canAssignTab = session !== null && canAssignMerchandiser(session.user.role, { status: tab })

  return (
    <section>
      <h1>Work Queue</h1>
      <div className="tabs" role="tablist">
        {PROTO_WORK_STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            role="tab"
            aria-selected={tab === status}
            className={tab === status ? 'active' : undefined}
            onClick={() => setTab(status)}
          >
            {TAB_LABELS[status]}
          </button>
        ))}
      </div>

      {session?.user.role === 'MERCHANDISER' && (
        <label className="choice">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />
          Mine
        </label>
      )}

      <AsyncView state={state}>
        {(protoWorks) => {
          const visible = mineOnly
            ? protoWorks.filter((protoWork) => protoWork.assignedMerchandiserId === session?.user.id)
            : protoWorks

          if (visible.length === 0) {
            const message =
              mineOnly && protoWorks.length > 0 ? mineEmptyMessage(tab) : tabEmptyMessage(tab, session?.user.role)
            return <p className="muted">{message}</p>
          }

          return (
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Project</th>
                  <th>Proto Request</th>
                  <th>Delivery date</th>
                  <th>Assigned to</th>
                  <th>Created</th>
                  {canAssignTab && <th>Assign</th>}
                </tr>
              </thead>
              <tbody>
                {visible.map((protoWork) => (
                  <tr key={protoWork.id}>
                    <td>
                      <Link to={`/proto-work/${protoWork.id}`}>{protoWork.code}</Link>
                    </td>
                    <td>
                      <Link to={`/projects/${protoWork.project.id}`}>{protoWork.project.name}</Link>
                    </td>
                    <td>
                      <Link to={`/proto-requests/${protoWork.protoRequest.id}`}>{protoWork.protoRequest.code}</Link>
                    </td>
                    <td>{formatDate(protoWork.currentDeliveryDate)}</td>
                    <td>{protoWork.assignedMerchandiser?.name ?? <span className="muted">—</span>}</td>
                    <td>{formatDate(protoWork.createdAt)}</td>
                    {canAssignTab && (
                      <td>
                        <AssignMerchandiserControl protoWork={protoWork} onChanged={reload} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }}
      </AsyncView>
    </section>
  )
}
