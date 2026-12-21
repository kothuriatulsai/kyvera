import type { ProjectMembership, UserSummary } from '@kyvera/shared-types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ALL_SESSIONS, adminSession, financeSession } from '../test/fixtures'
import { route, stubApi } from '../test/mockApi'
import { renderApp } from '../test/renderApp'

const ADMIN_USER: UserSummary = {
  id: 'u-admin',
  name: 'Alex Admin',
  email: 'admin@kyvera.dev',
  role: 'ADMIN',
  isActive: true,
  mustChangePassword: false,
  createdAt: '2026-09-01T00:00:00.000Z',
  canDelete: false,
}

const FINANCE_USER: UserSummary = {
  id: 'u-finance',
  name: 'Fran Finance',
  email: 'finance@kyvera.dev',
  role: 'FINANCE',
  isActive: true,
  mustChangePassword: false,
  createdAt: '2026-09-02T00:00:00.000Z',
  canDelete: true,
}

describe('GET /users', () => {
  it('lists users with their role and status', async () => {
    stubApi([route('GET', '/users', { body: [ADMIN_USER, FINANCE_USER] })])
    renderApp('/users', { session: adminSession })

    const row = (await screen.findByText('Fran Finance')).closest('tr')!
    expect(row.textContent).toContain('finance@kyvera.dev')
    expect(row.textContent).toContain('Active')
  })

  it('says so when there are no users yet', async () => {
    stubApi([route('GET', '/users', { body: [] })])
    renderApp('/users', { session: adminSession })

    await screen.findByText('No users yet.')
  })

  it('is not reachable by a non-admin - the route renders as not found, and never calls /users', async () => {
    const api = stubApi([route('GET', '/users', { body: [ADMIN_USER, FINANCE_USER] })])
    renderApp('/users', { session: financeSession })

    await screen.findByText('Page not found.')
    // The header's background task/notification-count polling (ADR 0014)
    // still fires on any authenticated page - what this test actually
    // guards is that the Users page component itself never mounts/fetches.
    expect(api.paths('GET')).not.toContain('/users')
  })
})

describe('New user form', () => {
  it('creates a user with no password field, reveals the generated one, and the list reflects it', async () => {
    let users: UserSummary[] = [ADMIN_USER]
    const api = stubApi([
      { method: 'GET', path: '/users', respond: () => ({ body: users }) },
      {
        method: 'POST',
        path: '/users',
        respond: (request) => {
          const body = request.body as { name: string; email: string; role: UserSummary['role'] }
          const created: UserSummary = {
            id: 'u-new',
            name: body.name,
            email: body.email,
            role: body.role,
            isActive: true,
            mustChangePassword: true,
            createdAt: '2026-10-07T00:00:00.000Z',
            canDelete: true,
          }
          users = [...users, created]
          return { status: 201, body: { user: created, temporaryPassword: 'generated-xyz789' } }
        },
      },
    ])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Alex Admin')

    expect(screen.queryByLabelText(/temporary password/i)).toBeNull()

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New Person' } })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@kyvera.dev' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create user' }))

    await screen.findByText('New Person') // the table row
    await screen.findByText('generated-xyz789') // the one-time reveal
    expect(api.calls.find((c) => c.path === '/users' && c.method === 'POST')?.body).toEqual({
      name: 'New Person',
      email: 'new@kyvera.dev',
      role: 'FINANCE',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByText('generated-xyz789')).toBeNull()
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('') // back to a fresh form
  })
})

describe('Role control', () => {
  it('requires an explicit Change + Confirm, and does nothing on select alone', async () => {
    let users: UserSummary[] = [ADMIN_USER, FINANCE_USER]
    const api = stubApi([
      { method: 'GET', path: '/users', respond: () => ({ body: users }) },
      {
        method: 'PATCH',
        path: '/users/u-finance/role',
        respond: (request) => {
          const { role } = request.body as { role: UserSummary['role'] }
          users = users.map((u) => (u.id === 'u-finance' ? { ...u, role } : u))
          return { body: users.find((u) => u.id === 'u-finance') }
        },
      },
    ])
    renderApp('/users', { session: adminSession })
    const row = (await screen.findByText('Fran Finance')).closest('tr')!
    const select = within(row).getByRole('combobox') as HTMLSelectElement

    fireEvent.change(select, { target: { value: 'MANAGEMENT' } })
    // Selecting alone must not submit anything.
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false)

    fireEvent.click(within(row).getByRole('button', { name: 'Change' }))
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false) // still waiting on the confirm
    expect(row.textContent).toMatch(/Change Fran Finance.s role to Management\?/)

    fireEvent.click(within(row).getByRole('button', { name: 'Confirm' }))

    await waitFor(() => expect(select.value).toBe('MANAGEMENT'))
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ role: 'MANAGEMENT' })
  })

  it('cancelling leaves the role unchanged and sends no request', async () => {
    const api = stubApi([route('GET', '/users', { body: [ADMIN_USER, FINANCE_USER] })])
    renderApp('/users', { session: adminSession })
    const row = (await screen.findByText('Fran Finance')).closest('tr')!
    const select = within(row).getByRole('combobox') as HTMLSelectElement

    fireEvent.change(select, { target: { value: 'MANAGEMENT' } })
    fireEvent.click(within(row).getByRole('button', { name: 'Change' }))
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }))

    expect(select.value).toBe('FINANCE')
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false)
  })
})

describe('Deactivate / reactivate controls', () => {
  it('requires an explicit confirm, then deactivates and reactivates a user', async () => {
    let user = FINANCE_USER
    const api = stubApi([
      { method: 'GET', path: '/users', respond: () => ({ body: [user] }) },
      {
        method: 'POST',
        path: '/users/u-finance/deactivate',
        respond: () => {
          user = { ...user, isActive: false }
          return { body: user }
        },
      },
      {
        method: 'POST',
        path: '/users/u-finance/reactivate',
        respond: () => {
          user = { ...user, isActive: true }
          return { body: user }
        },
      },
    ])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Fran Finance')
    expect(screen.getByText('Active')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain("Deactivate Fran Finance? They'll be signed out everywhere immediately.")
    expect(api.calls.some((c) => c.method === 'POST' && c.path.includes('deactivate'))).toBe(false) // still waiting on the confirm

    fireEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }))

    await screen.findByText('Inactive')
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Reactivate' }))

    await screen.findByText('Active')
  })

  it('cancelling sends no request', async () => {
    const api = stubApi([route('GET', '/users', { body: [FINANCE_USER] })])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Fran Finance')

    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  // ADR 0019 (N8): a plain attempt 409ing with a structured `projects` list
  // opens a second "Deactivate anyway" dialog instead of just showing the
  // message in the first one - confirming that re-submits with `force: true`.
  it('"Deactivate anyway": a blocked attempt opens a second dialog with real links; confirming it forces the deactivation', async () => {
    let user = FINANCE_USER
    const api = stubApi([
      { method: 'GET', path: '/users', respond: () => ({ body: [user] }) },
      {
        method: 'POST',
        path: '/users/u-finance/deactivate',
        respond: (request) => {
          const body = request.body as { force?: boolean }
          if (!body.force) {
            return {
              status: 409,
              body: {
                error: 'Cannot deactivate this user - they are the only active PMO on Project(s) PRJ-000001.',
                projects: [{ id: 'p1', code: 'PRJ-000001', name: 'Solar Lantern Proto' }],
              },
            }
          }
          user = { ...user, isActive: false }
          return { body: user }
        },
      },
    ])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Fran Finance')

    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }))
    const firstDialog = await screen.findByRole('dialog')
    fireEvent.click(within(firstDialog).getByRole('button', { name: 'Deactivate' }))

    const secondDialog = await screen.findByRole('dialog', { name: /anyway/ })
    expect(secondDialog.textContent).toContain('the only active PMO on Project(s) PRJ-000001')
    const link = within(secondDialog).getByRole('link', { name: 'PRJ-000001' })
    expect(link.getAttribute('href')).toBe('/projects/p1')

    fireEvent.click(within(secondDialog).getByRole('button', { name: 'Deactivate anyway' }))

    await screen.findByText('Inactive')
    const forcedCall = api.calls.find(
      (c) => c.method === 'POST' && c.path === '/users/u-finance/deactivate' && (c.body as { force?: boolean })?.force,
    )
    expect(forcedCall).toBeTruthy()
  })
})

describe('Delete control (ADR 0018, D1, N4)', () => {
  it('offers Delete only when the API marked the user canDelete', async () => {
    stubApi([route('GET', '/users', { body: [ADMIN_USER, FINANCE_USER] })])
    renderApp('/users', { session: adminSession })
    const deletable = (await screen.findByText('Fran Finance')).closest('tr')!
    const notDeletable = (await screen.findByText('admin@kyvera.dev')).closest('tr')!

    expect(within(deletable).getByRole('button', { name: 'Delete' })).toBeTruthy()
    expect(within(notDeletable).queryByRole('button', { name: 'Delete' })).toBeNull()
  })

  it('requires an explicit confirm, then deletes and reloads', async () => {
    let users: UserSummary[] = [ADMIN_USER, FINANCE_USER]
    const api = stubApi([
      { method: 'GET', path: '/users', respond: () => ({ body: users }) },
      {
        method: 'DELETE',
        path: '/users/u-finance',
        respond: () => {
          users = users.filter((u) => u.id !== 'u-finance')
          return { status: 204 }
        },
      },
    ])
    renderApp('/users', { session: adminSession })
    const row = (await screen.findByText('Fran Finance')).closest('tr')!

    fireEvent.click(within(row).getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain("Delete Fran Finance? This can't be undone.")
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false) // still waiting on the confirm

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(screen.queryByText('Fran Finance')).toBeNull())
    expect(api.calls.some((c) => c.path === '/users/u-finance' && c.method === 'DELETE')).toBe(true)
  })

  it('cancelling sends no request', async () => {
    const api = stubApi([route('GET', '/users', { body: [FINANCE_USER] })])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Fran Finance')

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false)
  })
})

describe('Reset password control', () => {
  it('requires an explicit confirm, then reveals the generated password exactly once', async () => {
    let user = FINANCE_USER
    const api = stubApi([
      { method: 'GET', path: '/users', respond: () => ({ body: [user] }) },
      {
        method: 'POST',
        path: '/users/u-finance/reset-password',
        respond: () => {
          user = { ...user, mustChangePassword: true }
          return { body: { user, temporaryPassword: 'generated-abc123' } }
        },
      },
    ])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Fran Finance')

    expect(screen.queryByLabelText(/new password/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain(
      "Reset password for Fran Finance? Their current or temporary password will stop working and they'll be signed out everywhere.",
    )
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false) // still waiting on the confirm

    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset password' }))

    await screen.findByText('generated-abc123')
    expect(api.calls.find((c) => c.method === 'POST' && c.path === '/users/u-finance/reset-password')).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: /Reset password for Fran Finance/ })).toBeNull()
    await screen.findByText('Awaiting first login')

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByText('generated-abc123')).toBeNull()
    expect(screen.getByRole('button', { name: 'Reset password' })).toBeTruthy()
  })

  it('cancelling sends no request', async () => {
    const api = stubApi([route('GET', '/users', { body: [FINANCE_USER] })])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Fran Finance')

    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('is hidden on the signed-in admin\'s own row - they use /account instead (N3)', async () => {
    stubApi([route('GET', '/users', { body: [ADMIN_USER, FINANCE_USER] })])
    renderApp('/users', { session: adminSession })
    const ownRow = (await screen.findByText('admin@kyvera.dev')).closest('tr')!
    const otherRow = (await screen.findByText('Fran Finance')).closest('tr')!

    expect(within(ownRow).queryByRole('button', { name: 'Reset password' })).toBeNull()
    expect(within(otherRow).getByRole('button', { name: 'Reset password' })).toBeTruthy()
  })
})

// N1: the "Show"/"Hide" toggle is now "Projects", opening the shared
// Popover component (components/Popover.tsx) rather than an inline block.
describe('Projects popover', () => {
  const membership: ProjectMembership = {
    id: 'm1',
    projectId: 'p1',
    project: { id: 'p1', code: 'PRJ-000001', name: 'Solar Lantern Proto' },
    userId: 'u-finance',
    addedById: 'u-admin',
    addedAt: '2026-09-02T00:00:00.000Z',
  }

  it('opens the panel and lists the user\'s projects', async () => {
    stubApi([
      route('GET', '/users', { body: [FINANCE_USER] }),
      route('GET', '/users/u-finance/projects', { body: [membership] }),
    ])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Fran Finance')

    expect(screen.queryByText('PRJ-000001')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))

    await screen.findByText('PRJ-000001')
  })

  it('says so when the user has no projects', async () => {
    stubApi([
      route('GET', '/users', { body: [FINANCE_USER] }),
      route('GET', '/users/u-finance/projects', { body: [] }),
    ])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Fran Finance')

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))

    await screen.findByText('No projects')
  })

  it('surfaces the API error message', async () => {
    stubApi([
      route('GET', '/users', { body: [FINANCE_USER] }),
      route('GET', '/users/u-finance/projects', { status: 500, body: { error: 'Something broke' } }),
    ])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Fran Finance')

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))

    expect((await screen.findByRole('alert')).textContent).toBe('Something broke')
  })

  it('closes on Escape, returning focus to the trigger, and refetches on reopen', async () => {
    let calls = 0
    stubApi([
      route('GET', '/users', { body: [FINANCE_USER] }),
      {
        method: 'GET',
        path: '/users/u-finance/projects',
        respond: () => {
          calls += 1
          return { body: [membership] }
        },
      },
    ])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Fran Finance')

    const trigger = screen.getByRole('button', { name: 'Projects' })
    fireEvent.click(trigger)
    await screen.findByText('PRJ-000001')
    expect(calls).toBe(1)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('PRJ-000001')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    fireEvent.click(trigger)
    await screen.findByText('PRJ-000001')
    expect(calls).toBe(2)
  })

  it('closes on click-outside', async () => {
    stubApi([
      route('GET', '/users', { body: [FINANCE_USER] }),
      route('GET', '/users/u-finance/projects', { body: [membership] }),
    ])
    renderApp('/users', { session: adminSession })
    await screen.findByText('Fran Finance')

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
    await screen.findByText('PRJ-000001')

    fireEvent.mouseDown(document.body)

    expect(screen.queryByText('PRJ-000001')).toBeNull()
  })
})

describe('Users nav link', () => {
  it('is shown to ADMIN', async () => {
    stubApi([route('GET', '/projects', { body: [] })])
    renderApp('/projects', { session: adminSession })

    await screen.findByText('No projects yet.')
    expect(screen.getByRole('link', { name: 'Users' })).toBeTruthy()
  })

  it.each(ALL_SESSIONS.filter((s) => s.user.role !== 'ADMIN'))('is not shown to $user.role', async (session) => {
    stubApi([route('GET', '/projects', { body: [] })])
    renderApp('/projects', { session })

    await screen.findByText('No projects yet.')
    expect(screen.queryByRole('link', { name: 'Users' })).toBeNull()
  })
})
