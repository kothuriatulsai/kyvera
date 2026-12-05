import { fetchManufacturers } from '../api/manufacturers'
import { AsyncView } from '../components/AsyncView'
import { ManufacturerRow } from '../components/ManufacturerRow'
import { NewManufacturerForm } from '../components/NewManufacturerForm'
import { useAsyncWithReload } from '../hooks/useAsync'

/** PMO/ADMIN-only (ADR 0015 point 1): the server 403s everyone else; the
 * web app 404s them via `RequireRole`, same as `/users` (ADR 0011). Lists
 * every Manufacturer, active or not - deactivated, never deleted. */
export function ManufacturersPage() {
  const { state, reload } = useAsyncWithReload(() => fetchManufacturers(true))

  return (
    <section>
      <h1>Manufacturers</h1>
      <AsyncView state={state}>
        {(manufacturers) =>
          manufacturers.length === 0 ? (
            <p className="muted">No manufacturers yet.</p>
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
                {manufacturers.map((manufacturer) => (
                  <ManufacturerRow key={manufacturer.id} manufacturer={manufacturer} onChanged={reload} />
                ))}
              </tbody>
            </table>
          )
        }
      </AsyncView>

      <NewManufacturerForm onCreated={reload} />
    </section>
  )
}
