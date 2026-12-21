import type { Task } from '@kyvera/shared-types'
import { useEffect } from 'react'
import { Link } from 'react-router'
import { fetchMyTasks } from '../api/tasks'
import { AsyncView } from '../components/AsyncView'
import { useAsyncWithReload } from '../hooks/useAsync'
import { myCountsRefreshed } from '../lib/activityEvents'

/** U3: overdue first, then newest first by `occurredAt` within each group -
 * "overdue" comes straight from the server (`taskService`), never
 * recomputed here, so this page doesn't have to know which task types can
 * even be overdue. */
function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1
    return b.occurredAt.localeCompare(a.occurredAt)
  })
}

/** ADR 0014: home page for every role. Computed, never stored - every item
 * here is something this viewer can already open (built on top of
 * services/visibility.ts), so there's nothing to gate in the UI beyond
 * rendering whatever the API sends back.
 *
 * B3: reloads whenever the nav badge's own count refreshes (its 60s poll,
 * or immediately after this user's own action - see
 * useBackgroundCounts.ts/activityEvents.ts) - previously the badge number
 * and this list could disagree until the user navigated away and back. */
export function MyTasksPage() {
  const { state, reload } = useAsyncWithReload(fetchMyTasks)

  useEffect(() => myCountsRefreshed.on(() => void reload()), [reload])

  return (
    <section>
      <h1>My tasks</h1>
      <AsyncView state={state}>
        {(tasks) => {
          const sorted = sortTasks(tasks)
          return sorted.length === 0 ? (
            <p className="muted">No tasks right now.</p>
          ) : (
            <ul className="task-list">
              {sorted.map((task, index) => (
                <li key={`${task.link}-${index}`}>
                  {task.overdue && <span className="badge badge-overdue">Overdue</span>}{' '}
                  <Link to={task.link}>{task.message}</Link>
                  {/* ADR 0019 (N8): projectCode is absent only for
                      MANAGEMENT_UNAVAILABLE - a system-wide condition with
                      no single Project to name. */}
                  {task.projectCode && <span className="muted"> ({task.projectCode})</span>}
                </li>
              ))}
            </ul>
          )
        }}
      </AsyncView>
    </section>
  )
}
