import type { QaResourceMaster } from '@kyvera/shared-types'
import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ALL_SESSIONS, adminSession, financeSession, pmoSession, pmoUser } from '../test/fixtures'
import { route, stubApi } from '../test/mockApi'
import { renderApp } from '../test/renderApp'

const ACME_LABS: QaResourceMaster = {
  id: 'qa-acme',
  name: 'Acme QA Labs',
  contactName: 'Quinn Acme',
  contactEmail: 'quinn@acmeqa.test',
  contactPhone: '555-0200',
  isActive: true,
  createdById: pmoUser.id,
  createdAt: '2026-10-01T00:00:00.000Z',
  canDelete: false,
}

const SECOND: QaResourceMaster = {
  id: 'qa-second',
  name: 'Second QA Labs',
  contactName: null,
  contactEmail: null,
  contactPhone: null,
  isActive: false,
  createdById: pmoUser.id,
  createdAt: '2026-10-02T00:00:00.000Z',
  canDelete: false,
}

describe('GET /qa-resources', () => {
  it('lists QA resources with their contact info and status, active or not', async () => {
    stubApi([route('GET', '/qa-resources', { body: [ACME_LABS, SECOND] })])
    renderApp('/qa-resources', { session: pmoSession })

    const activeRow = (await screen.findByText('Acme QA Labs')).closest('tr')!
    expect(activeRow.textContent).toContain('Quinn Acme')
    expect(activeRow.textContent).toContain('quinn@acmeqa.test')
    expect(activeRow.textContent).toContain('Active')

    const inactiveRow = screen.getByText('Second QA Labs').closest('tr')!
    expect(inactiveRow.textContent).toContain('Inactive')
  })

  it('requests the full roster, including inactive QA resources', async () => {
    const api = stubApi([route('GET', '/qa-resources', { body: [] })])
    renderApp('/qa-resources', { session: pmoSession })

    await screen.findByText('No QA resources yet.')
    const urls = api.fetchMock.mock.calls.map((call) => String(call[0]))
    expect(urls.some((url) => url.includes('/qa-resources') && url.includes('includeInactive=true'))).toBe(true)
  })

  it('says so when there are no QA resources yet', async () => {
    stubApi([route('GET', '/qa-resources', { body: [] })])
    renderApp('/qa-resources', { session: adminSession })

    await screen.findByText('No QA resources yet.')
  })

  it('is not reachable by a non-PMO/ADMIN role - the route renders as not found, and never calls /qa-resources', async () => {
    const api = stubApi([route('GET', '/qa-resources', { body: [ACME_LABS] })])
    renderApp('/qa-resources', { session: financeSession })

    await screen.findByText('Page not found.')
    expect(api.paths('GET')).not.toContain('/qa-resources')
  })
})

describe('New QA resource form', () => {
  it('creates a QA resource with only a name, and the list reflects it', async () => {
    let qaResources: QaResourceMaster[] = []
    const api = stubApi([
      { method: 'GET', path: '/qa-resources', respond: () => ({ body: qaResources }) },
      {
        method: 'POST',
        path: '/qa-resources',
        respond: (request) => {
          const body = request.body as { name: string }
          const created: QaResourceMaster = {
            id: 'qa-new',
            name: body.name,
            contactName: null,
            contactEmail: null,
            contactPhone: null,
            isActive: true,
            createdById: pmoUser.id,
            createdAt: '2026-11-10T00:00:00.000Z',
            canDelete: true,
          }
          qaResources = [...qaResources, created]
          return { status: 201, body: created }
        },
      },
    ])
    renderApp('/qa-resources', { session: pmoSession })
    await screen.findByText('No QA resources yet.')

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New QA Labs' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create QA resource' }))

    await screen.findByText('New QA Labs')
    expect(api.calls.find((c) => c.path === '/qa-resources' && c.method === 'POST')?.body).toEqual({
      name: 'New QA Labs',
    })
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('')
  })
})

describe('Edit control', () => {
  it('edits the contact fields in place and the list reflects it', async () => {
    let qaResource = ACME_LABS
    const api = stubApi([
      { method: 'GET', path: '/qa-resources', respond: () => ({ body: [qaResource] }) },
      {
        method: 'PATCH',
        path: '/qa-resources/qa-acme',
        respond: (request) => {
          qaResource = { ...qaResource, ...(request.body as Partial<QaResourceMaster>) }
          return { body: qaResource }
        },
      },
    ])
    renderApp('/qa-resources', { session: pmoSession })
    const row = (await screen.findByText('Acme QA Labs')).closest('tr')!

    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('Contact email'), { target: { value: 'new@acmeqa.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await screen.findByText('new@acmeqa.test')
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      name: 'Acme QA Labs',
      contactName: 'Quinn Acme',
      contactEmail: 'new@acmeqa.test',
      contactPhone: '555-0200',
    })
  })

  it('cancelling leaves the QA resource unchanged and sends no request', async () => {
    const api = stubApi([route('GET', '/qa-resources', { body: [ACME_LABS] })])
    renderApp('/qa-resources', { session: pmoSession })
    const row = (await screen.findByText('Acme QA Labs')).closest('tr')!

    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('Contact email'), { target: { value: 'discarded@acmeqa.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await screen.findByText('quinn@acmeqa.test')
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false)
  })
})

describe('Deactivate / reactivate controls', () => {
  it('deactivates then reactivates a QA resource', async () => {
    let qaResource = ACME_LABS
    stubApi([
      { method: 'GET', path: '/qa-resources', respond: () => ({ body: [qaResource] }) },
      {
        method: 'POST',
        path: '/qa-resources/qa-acme/deactivate',
        respond: () => {
          qaResource = { ...qaResource, isActive: false }
          return { body: qaResource }
        },
      },
      {
        method: 'POST',
        path: '/qa-resources/qa-acme/reactivate',
        respond: () => {
          qaResource = { ...qaResource, isActive: true }
          return { body: qaResource }
        },
      },
    ])
    renderApp('/qa-resources', { session: pmoSession })
    await screen.findByText('Acme QA Labs')
    expect(screen.getByText('Active')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }))

    await screen.findByText('Inactive')
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Reactivate' }))

    await screen.findByText('Active')
  })
})

describe('Delete control (ADR 0020)', () => {
  it('offers Delete only when the API marked the QA resource canDelete', async () => {
    const deletable = { ...SECOND, canDelete: true }
    stubApi([route('GET', '/qa-resources', { body: [ACME_LABS, deletable] })])
    renderApp('/qa-resources', { session: pmoSession })

    const notDeletableRow = (await screen.findByText('Acme QA Labs')).closest('tr')!
    const deletableRow = screen.getByText('Second QA Labs').closest('tr')!

    expect(within(notDeletableRow).queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(within(deletableRow).getByRole('button', { name: 'Delete' })).toBeTruthy()
  })

  it('requires an explicit confirm, then deletes and reloads', async () => {
    let qaResources: QaResourceMaster[] = [{ ...ACME_LABS, canDelete: true }]
    const api = stubApi([
      { method: 'GET', path: '/qa-resources', respond: () => ({ body: qaResources }) },
      {
        method: 'DELETE',
        path: '/qa-resources/qa-acme',
        respond: () => {
          qaResources = []
          return { status: 204 }
        },
      },
    ])
    renderApp('/qa-resources', { session: pmoSession })
    await screen.findByText('Acme QA Labs')

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain("Delete Acme QA Labs? This can't be undone.")
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false)

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await screen.findByText('No QA resources yet.')
    expect(api.calls.some((c) => c.path === '/qa-resources/qa-acme' && c.method === 'DELETE')).toBe(true)
  })
})

describe('QA Resources nav link', () => {
  it.each([pmoSession, adminSession])('is shown to $user.role', async (session) => {
    stubApi([route('GET', '/projects', { body: [] })])
    renderApp('/projects', { session })

    await screen.findByText('No projects yet.')
    expect(screen.getByRole('link', { name: 'QA Resources' })).toBeTruthy()
  })

  it.each(ALL_SESSIONS.filter((s) => s.user.role !== 'PMO' && s.user.role !== 'ADMIN'))(
    'is not shown to $user.role',
    async (session) => {
      stubApi([route('GET', '/projects', { body: [] })])
      renderApp('/projects', { session })

      await screen.findByText('No projects yet.')
      expect(screen.queryByRole('link', { name: 'QA Resources' })).toBeNull()
    },
  )
})
