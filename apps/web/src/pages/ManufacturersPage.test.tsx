import type { ManufacturerMaster } from '@kyvera/shared-types'
import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ALL_SESSIONS, adminSession, financeSession, pmoSession, pmoUser } from '../test/fixtures'
import { route, stubApi } from '../test/mockApi'
import { renderApp } from '../test/renderApp'

const ACME: ManufacturerMaster = {
  id: 'm-acme',
  name: 'Acme Fabrication',
  contactName: 'Alice Acme',
  contactEmail: 'alice@acme.test',
  contactPhone: '555-0100',
  isActive: true,
  createdById: pmoUser.id,
  createdAt: '2026-10-01T00:00:00.000Z',
  canDelete: false,
}

const SECOND: ManufacturerMaster = {
  id: 'm-second',
  name: 'Second Fabrication',
  contactName: null,
  contactEmail: null,
  contactPhone: null,
  isActive: false,
  createdById: pmoUser.id,
  createdAt: '2026-10-02T00:00:00.000Z',
  canDelete: false,
}

describe('GET /manufacturers', () => {
  it('lists manufacturers with their contact info and status, active or not', async () => {
    stubApi([route('GET', '/manufacturers', { body: [ACME, SECOND] })])
    renderApp('/manufacturers', { session: pmoSession })

    const activeRow = (await screen.findByText('Acme Fabrication')).closest('tr')!
    expect(activeRow.textContent).toContain('Alice Acme')
    expect(activeRow.textContent).toContain('alice@acme.test')
    expect(activeRow.textContent).toContain('Active')

    const inactiveRow = screen.getByText('Second Fabrication').closest('tr')!
    expect(inactiveRow.textContent).toContain('Inactive')
  })

  it('requests the full roster, including inactive manufacturers', async () => {
    const api = stubApi([route('GET', '/manufacturers', { body: [] })])
    renderApp('/manufacturers', { session: pmoSession })

    await screen.findByText('No manufacturers yet.')
    // includeInactive=true is in the query string, not the path (which `calls`
    // records as just the pathname) - assert via the mock's recorded full URL.
    const urls = api.fetchMock.mock.calls.map((call) => String(call[0]))
    expect(urls.some((url) => url.includes('/manufacturers') && url.includes('includeInactive=true'))).toBe(true)
  })

  it('says so when there are no manufacturers yet', async () => {
    stubApi([route('GET', '/manufacturers', { body: [] })])
    renderApp('/manufacturers', { session: adminSession })

    await screen.findByText('No manufacturers yet.')
  })

  it('is not reachable by a non-PMO/ADMIN role - the route renders as not found, and never calls /manufacturers', async () => {
    const api = stubApi([route('GET', '/manufacturers', { body: [ACME] })])
    renderApp('/manufacturers', { session: financeSession })

    await screen.findByText('Page not found.')
    expect(api.paths('GET')).not.toContain('/manufacturers')
  })
})

describe('New manufacturer form', () => {
  it('creates a manufacturer with only a name, and the list reflects it', async () => {
    let manufacturers: ManufacturerMaster[] = []
    const api = stubApi([
      { method: 'GET', path: '/manufacturers', respond: () => ({ body: manufacturers }) },
      {
        method: 'POST',
        path: '/manufacturers',
        respond: (request) => {
          const body = request.body as { name: string }
          const created: ManufacturerMaster = {
            id: 'm-new',
            name: body.name,
            contactName: null,
            contactEmail: null,
            contactPhone: null,
            isActive: true,
            createdById: pmoUser.id,
            createdAt: '2026-11-10T00:00:00.000Z',
            canDelete: true,
          }
          manufacturers = [...manufacturers, created]
          return { status: 201, body: created }
        },
      },
    ])
    renderApp('/manufacturers', { session: pmoSession })
    await screen.findByText('No manufacturers yet.')

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New Fab' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create manufacturer' }))

    await screen.findByText('New Fab')
    expect(api.calls.find((c) => c.path === '/manufacturers' && c.method === 'POST')?.body).toEqual({
      name: 'New Fab',
    })
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('') // back to a fresh form
  })
})

describe('Edit control', () => {
  it('edits the contact fields in place and the list reflects it', async () => {
    let manufacturer = ACME
    const api = stubApi([
      { method: 'GET', path: '/manufacturers', respond: () => ({ body: [manufacturer] }) },
      {
        method: 'PATCH',
        path: '/manufacturers/m-acme',
        respond: (request) => {
          manufacturer = { ...manufacturer, ...(request.body as Partial<ManufacturerMaster>) }
          return { body: manufacturer }
        },
      },
    ])
    renderApp('/manufacturers', { session: pmoSession })
    const row = (await screen.findByText('Acme Fabrication')).closest('tr')!

    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('Contact email'), { target: { value: 'new@acme.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await screen.findByText('new@acme.test')
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      name: 'Acme Fabrication',
      contactName: 'Alice Acme',
      contactEmail: 'new@acme.test',
      contactPhone: '555-0100',
    })
  })

  it('cancelling leaves the manufacturer unchanged and sends no request', async () => {
    const api = stubApi([route('GET', '/manufacturers', { body: [ACME] })])
    renderApp('/manufacturers', { session: pmoSession })
    const row = (await screen.findByText('Acme Fabrication')).closest('tr')!

    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('Contact email'), { target: { value: 'discarded@acme.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await screen.findByText('alice@acme.test')
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false)
  })
})

describe('Deactivate / reactivate controls', () => {
  it('deactivates then reactivates a manufacturer', async () => {
    let manufacturer = ACME
    stubApi([
      { method: 'GET', path: '/manufacturers', respond: () => ({ body: [manufacturer] }) },
      {
        method: 'POST',
        path: '/manufacturers/m-acme/deactivate',
        respond: () => {
          manufacturer = { ...manufacturer, isActive: false }
          return { body: manufacturer }
        },
      },
      {
        method: 'POST',
        path: '/manufacturers/m-acme/reactivate',
        respond: () => {
          manufacturer = { ...manufacturer, isActive: true }
          return { body: manufacturer }
        },
      },
    ])
    renderApp('/manufacturers', { session: pmoSession })
    await screen.findByText('Acme Fabrication')
    expect(screen.getByText('Active')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }))

    await screen.findByText('Inactive')
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Reactivate' }))

    await screen.findByText('Active')
  })
})

describe('Delete control (ADR 0018, D1, N6)', () => {
  it('offers Delete only when the API marked the manufacturer canDelete', async () => {
    const deletableManufacturer = { ...SECOND, canDelete: true }
    stubApi([route('GET', '/manufacturers', { body: [ACME, deletableManufacturer] })])
    renderApp('/manufacturers', { session: pmoSession })

    const notDeletable = (await screen.findByText('Acme Fabrication')).closest('tr')!
    const deletable = screen.getByText('Second Fabrication').closest('tr')!

    expect(within(notDeletable).queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(within(deletable).getByRole('button', { name: 'Delete' })).toBeTruthy()
  })

  it('requires an explicit confirm, then deletes and reloads', async () => {
    let manufacturers: ManufacturerMaster[] = [{ ...ACME, canDelete: true }]
    const api = stubApi([
      { method: 'GET', path: '/manufacturers', respond: () => ({ body: manufacturers }) },
      {
        method: 'DELETE',
        path: '/manufacturers/m-acme',
        respond: () => {
          manufacturers = []
          return { status: 204 }
        },
      },
    ])
    renderApp('/manufacturers', { session: pmoSession })
    await screen.findByText('Acme Fabrication')

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain("Delete Acme Fabrication? This can't be undone.")
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false) // still waiting on the confirm

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await screen.findByText('No manufacturers yet.')
    expect(api.calls.some((c) => c.path === '/manufacturers/m-acme' && c.method === 'DELETE')).toBe(true)
  })

  it('cancelling sends no request', async () => {
    const api = stubApi([route('GET', '/manufacturers', { body: [{ ...ACME, canDelete: true }] })])
    renderApp('/manufacturers', { session: pmoSession })
    await screen.findByText('Acme Fabrication')

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false)
  })
})

describe('Manufacturers nav link', () => {
  it.each([pmoSession, adminSession])('is shown to $user.role', async (session) => {
    stubApi([route('GET', '/projects', { body: [] })])
    renderApp('/projects', { session })

    await screen.findByText('No projects yet.')
    expect(screen.getByRole('link', { name: 'Manufacturers' })).toBeTruthy()
  })

  it.each(ALL_SESSIONS.filter((s) => s.user.role !== 'PMO' && s.user.role !== 'ADMIN'))(
    'is not shown to $user.role',
    async (session) => {
      stubApi([route('GET', '/projects', { body: [] })])
      renderApp('/projects', { session })

      await screen.findByText('No projects yet.')
      expect(screen.queryByRole('link', { name: 'Manufacturers' })).toBeNull()
    },
  )
})
