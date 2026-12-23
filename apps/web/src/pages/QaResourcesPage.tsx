import { fetchQaResources } from '../api/qaResources'
import { AsyncView } from '../components/AsyncView'
import { NewQaResourceForm } from '../components/NewQaResourceForm'
import { QaResourceRow } from '../components/QaResourceRow'
import { useAsyncWithReload } from '../hooks/useAsync'

/** PMO/ADMIN-only (ADR 0020 point 1): the server 403s everyone else; the
 * web app 404s them via `RequireRole`, same as `/manufacturers`/`/users`.
 * Lists every QA resource, active or not - deactivated, never deleted. */
export function QaResourcesPage() {
  const { state, reload } = useAsyncWithReload(() => fetchQaResources(true))

  return (
    <section>
      <h1>QA Resources</h1>
      <AsyncView state={state}>
        {(qaResources) =>
          qaResources.length === 0 ? (
            <p className="muted">No QA resources yet.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Contact name</th>
                  <th>Contact email</th>
                  <th>Contact phone</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {qaResources.map((qaResource) => (
                  <QaResourceRow key={qaResource.id} qaResource={qaResource} onChanged={reload} />
                ))}
              </tbody>
            </table>
          )
        }
      </AsyncView>

      <NewQaResourceForm onCreated={reload} />
    </section>
  )
}
