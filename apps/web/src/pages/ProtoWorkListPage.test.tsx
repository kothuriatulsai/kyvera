import type { ProjectMember, ProtoWork, UserRole } from '@kyvera/shared-types'
import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  ALL_SESSIONS,
  adminSession,
  financeSession,
  merchandiserSession,
  merchandiserUser,
  pmoSession,
  pmoUser,
} from '../test/fixtures'
import { route, stubApi } from '../test/mockApi'
import { renderApp } from '../test/renderApp'

const LIST = '/proto-work'

function protoWork(overrides: Partial<ProtoWork> = {}): ProtoWork {
  return {
    id: 'pw1',
    code: 'PW-000001',
    projectId: 'p1',
    project: { id: 'p1', code: 'PRJ-000001', name: 'Solar Lantern Proto' },
    protoRequestId: 'proto1',
    protoRequest: { id: 'proto1', code: 'PR-000001' },
    status: 'QUEUED',
    assignedMerchandiserId: null,
    assignedMerchandiser: null,
    assignedAt: null,
    assignedById: null,
    assignedBy: null,
    currentDeliveryDate: '2027-01-15T00:00:00.000Z',
    completedAt: null,
    completedById: null,
    completedBy: null,
    createdAt: '2026-09-13T00:00:00.000Z',
    deliveryConfirmations: [],
    updates: [],
    ...overrides,
  }
}

function memberOf(user: typeof merchandiserUser): ProjectMember {
  return {
    id: `member-${user.id}`,
    projectId: 'p1',
    userId: user.id,
    user,
    addedById: pmoUser.id,
    addedBy: pmoUser,
    addedAt: '2026-09-01T00:00:00.000Z',
  }
}

describe('GET /proto-work?status=QUEUED', () => {
  it('lists queued Proto Works, linking to the Proto Work, Project, and Proto Request', async () => {
    const api = stubApi([route('GET', LIST, { body: [protoWork()] })])
    renderApp(LIST, { session: adminSession })

    const link = await screen.findByRole('link', { name: 'PW-000001' })
    expect(link.getAttribute('href')).toBe('/proto-work/pw1')
    expect(screen.getByRole('link', { name: 'Solar Lantern Proto' }).getAttribute('href')).toBe('/projects/p1')
    expect(screen.getByRole('link', { name: 'PR-000001' }).getAttribute('href')).toBe('/proto-requests/proto1')

    const urls = api.fetchMock.mock.calls.map((call) => String(call[0]))
    expect(urls.some((url) => url.includes('/proto-work') && url.includes('status=QUEUED'))).toBe(true)
  })

  // U5: tab- and role-aware empty-state copy - PMO/ADMIN are the only
  // roles who can act on an empty Queued tab (confirming a Proto Request).
  it('says why the queue is empty, for PMO/ADMIN', async () => {
    stubApi([route('GET', LIST, { body: [] })])
    renderApp(LIST, { session: adminSession })

    await screen.findByText('Nothing waiting. Proto Works appear here after PMO confirms a Proto Request.')
  })

  it('says so with neutral copy for a role that cannot act on it', async () => {
    stubApi([route('GET', LIST, { body: [] })])
    renderApp(LIST, { session: financeSession })

    await screen.findByText('Nothing waiting in the queue right now.')
  })
})

describe('Assign control', () => {
  it.each(['PMO', 'ADMIN'] as UserRole[])('shows an Assign column and control to %s', async (role) => {
    const session = role === 'PMO' ? pmoSession : adminSession
    stubApi([
      route('GET', LIST, { body: [protoWork()] }),
      route('GET', '/projects/p1/members', { body: [memberOf(merchandiserUser)] }),
    ])
    renderApp(LIST, { session })

    await screen.findByRole('heading', { name: 'Assign merchandiser' })
  })

  it.each(ALL_SESSIONS.filter((s) => s.user.role !== 'PMO' && s.user.role !== 'ADMIN'))(
    'hides the Assign column entirely from $user.role',
    async (session) => {
      stubApi([route('GET', LIST, { body: [protoWork()] })])
      renderApp(LIST, { session })

      await screen.findByRole('link', { name: 'PW-000001' })
      expect(screen.queryByRole('columnheader', { name: 'Assign' })).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Assign merchandiser' })).toBeNull()
    },
  )

  it('only offers active Merchandiser members, and assigns on submit', async () => {
    const inactiveMerchandiser = { ...merchandiserUser, id: 'u-inactive', name: 'Ines Inactive', isActive: false }
    // Stateful GET: once assigned, the item is no longer QUEUED, so the
    // reloaded (still QUEUED-filtered) list comes back empty - an
    // observable DOM change to wait for, so the test doesn't return (and
    // unmount) before its own reload has actually settled, leaving a
    // dangling fetch that could resolve into a *later* test's mock
    // instead (a real, order-dependent failure found this - not a
    // hypothetical one).
    let items = [protoWork()]
    const api = stubApi([
      { method: 'GET', path: LIST, respond: () => ({ body: items }) },
      route('GET', '/projects/p1/members', {
        body: [memberOf(merchandiserUser), memberOf(inactiveMerchandiser)],
      }),
      {
        method: 'POST',
        path: '/proto-work/pw1/assign',
        respond: () => {
          items = []
          return {
            status: 201,
            body: protoWork({ status: 'ASSIGNED', assignedMerchandiserId: merchandiserUser.id, assignedMerchandiser: merchandiserUser }),
          }
        },
      },
    ])
    renderApp(LIST, { session: pmoSession })
    await screen.findByRole('heading', { name: 'Assign merchandiser' })

    const select = screen.getByLabelText('Merchandiser') as HTMLSelectElement
    expect(within(select).queryByText('Ines Inactive')).toBeNull()

    fireEvent.change(select, { target: { value: merchandiserUser.id } })
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))

    await screen.findByText('Nothing waiting. Proto Works appear here after PMO confirms a Proto Request.')
    const call = api.calls.find((c) => c.path === '/proto-work/pw1/assign' && c.method === 'POST')
    expect(call?.body).toEqual({ merchandiserId: merchandiserUser.id })
  })

  it('surfaces a server error without crashing', async () => {
    stubApi([
      route('GET', LIST, { body: [protoWork()] }),
      route('GET', '/projects/p1/members', { body: [memberOf(merchandiserUser)] }),
      route('POST', '/proto-work/pw1/assign', { status: 400, body: { error: 'Only an active user can be assigned to a Proto Work' } }),
    ])
    renderApp(LIST, { session: pmoSession })
    await screen.findByRole('heading', { name: 'Assign merchandiser' })

    fireEvent.change(screen.getByLabelText('Merchandiser'), { target: { value: merchandiserUser.id } })
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))

    expect((await screen.findByRole('alert')).textContent).toBe('Only an active user can be assigned to a Proto Work')
  })
})

describe('Workload count (ADR 0015 step 20, "considering workload")', () => {
  it("shows each candidate's active (ASSIGNED, not COMPLETED) Proto Work count", async () => {
    const busy = { ...merchandiserUser, id: 'u-merch-busy', name: 'Milo Busy' }
    stubApi([
      {
        method: 'GET',
        path: LIST,
        respond: (request) =>
          request.query.includes('ASSIGNED')
            ? {
                body: [
                  protoWork({ id: 'a1', status: 'ASSIGNED', assignedMerchandiserId: busy.id, assignedMerchandiser: busy }),
                  protoWork({ id: 'a2', status: 'ASSIGNED', assignedMerchandiserId: busy.id, assignedMerchandiser: busy }),
                ],
              }
            : { body: [protoWork()] },
      },
      route('GET', '/projects/p1/members', { body: [memberOf(merchandiserUser), memberOf(busy)] }),
    ])
    renderApp(LIST, { session: pmoSession })

    const heading = await screen.findByRole('heading', { name: 'Assign merchandiser' })
    const text = heading.parentElement?.textContent ?? ''
    expect(text).toContain(`${merchandiserUser.name} (0 in progress)`)
    expect(text).toContain('Milo Busy (2 in progress)')
  })
})

describe('No Merchandiser members yet', () => {
  it('links to the Team page instead of a dead end', async () => {
    stubApi([route('GET', LIST, { body: [protoWork()] }), route('GET', '/projects/p1/members', { body: [] })])
    renderApp(LIST, { session: pmoSession })

    const link = await screen.findByRole('link', { name: 'Add one on the Team page' })
    expect(link.getAttribute('href')).toBe('/projects/p1')
  })
})

describe('Tabs', () => {
  it('defaults to Queued, and switching tabs refetches with the matching status', async () => {
    const api = stubApi([route('GET', LIST, { body: [] })])
    renderApp(LIST, { session: adminSession })
    await screen.findByText('Nothing waiting. Proto Works appear here after PMO confirms a Proto Request.')

    expect(screen.getByRole('tab', { name: 'Queued' }).getAttribute('aria-selected')).toBe('true')

    fireEvent.click(screen.getByRole('tab', { name: 'In progress' }))
    await vi.waitFor(() => {
      const urls = api.fetchMock.mock.calls.map((call) => String(call[0]))
      expect(urls.some((url) => url.includes('status=ASSIGNED'))).toBe(true)
    })
    expect(screen.getByRole('tab', { name: 'In progress' }).getAttribute('aria-selected')).toBe('true')

    fireEvent.click(screen.getByRole('tab', { name: 'Completed' }))
    await vi.waitFor(() => {
      const urls = api.fetchMock.mock.calls.map((call) => String(call[0]))
      expect(urls.some((url) => url.includes('status=COMPLETED'))).toBe(true)
    })
  })

  it('hides the Assign column on the Completed tab, even for PMO/ADMIN', async () => {
    stubApi([route('GET', LIST, { body: [protoWork({ status: 'COMPLETED' })] })])
    renderApp(LIST, { session: pmoSession })

    fireEvent.click(screen.getByRole('tab', { name: 'Completed' }))

    await screen.findByRole('link', { name: 'PW-000001' })
    expect(screen.queryByRole('columnheader', { name: 'Assign' })).toBeNull()
  })
})

// U5: the other two tabs' generic (role-agnostic) empty-state copy.
describe('Tab-aware empty states (U5)', () => {
  it('explains the In progress tab is about work assigned to a Merchandiser', async () => {
    stubApi([route('GET', LIST, { body: [] })])
    renderApp(LIST, { session: pmoSession })

    fireEvent.click(screen.getByRole('tab', { name: 'In progress' }))

    await screen.findByText('No Proto Work is currently assigned to a Merchandiser.')
  })

  it('explains the Completed tab is about finished work', async () => {
    stubApi([route('GET', LIST, { body: [] })])
    renderApp(LIST, { session: pmoSession })

    fireEvent.click(screen.getByRole('tab', { name: 'Completed' }))

    await screen.findByText('No Proto Work has been completed yet.')
  })

  // Distinct from "the tab itself is empty" - here the tab has items, just
  // none assigned to this Merchandiser specifically.
  it('tells a Merchandiser "Mine" matched nothing, distinct from the tab being empty', async () => {
    const someoneElses = protoWork({
      status: 'ASSIGNED',
      assignedMerchandiserId: 'u-other',
      assignedMerchandiser: { ...merchandiserUser, id: 'u-other', name: 'Other Merch' },
    })
    stubApi([route('GET', LIST, { body: [someoneElses] })])
    renderApp(LIST, { session: merchandiserSession })
    fireEvent.click(screen.getByRole('tab', { name: 'In progress' }))
    await screen.findByRole('link', { name: 'PW-000001' })

    fireEvent.click(screen.getByLabelText('Mine'))

    await screen.findByText('Nothing assigned to you right now, though other Merchandisers have work in progress.')
  })
})

describe('Mine filter', () => {
  it('is shown only to MERCHANDISER, and narrows the list client-side to their own assignments', async () => {
    const mine = protoWork({
      status: 'ASSIGNED',
      assignedMerchandiserId: merchandiserUser.id,
      assignedMerchandiser: merchandiserUser,
    })
    const someoneElses = protoWork({
      id: 'pw2',
      code: 'PW-000002',
      status: 'ASSIGNED',
      assignedMerchandiserId: 'u-other',
      assignedMerchandiser: { ...merchandiserUser, id: 'u-other', name: 'Other Merch' },
    })
    stubApi([route('GET', LIST, { body: [mine, someoneElses] })])
    renderApp(LIST, { session: merchandiserSession })
    fireEvent.click(screen.getByRole('tab', { name: 'In progress' }))

    await screen.findByRole('link', { name: 'PW-000001' })
    expect(screen.getByRole('link', { name: 'PW-000002' })).toBeTruthy()

    fireEvent.click(screen.getByLabelText('Mine'))

    expect(screen.getByRole('link', { name: 'PW-000001' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'PW-000002' })).toBeNull()
  })

  it('is not shown to other roles', async () => {
    stubApi([route('GET', LIST, { body: [] })])
    renderApp(LIST, { session: pmoSession })

    await screen.findByText('Nothing waiting. Proto Works appear here after PMO confirms a Proto Request.')
    expect(screen.queryByLabelText('Mine')).toBeNull()
  })
})

describe('Work Queue nav link', () => {
  it('is shown to every role', async () => {
    for (const session of [pmoSession, adminSession, financeSession]) {
      stubApi([route('GET', '/projects', { body: [] })])
      const { unmount } = renderApp('/projects', { session })
      await screen.findByText('No projects yet.')
      expect(screen.getByRole('link', { name: 'Work Queue' })).toBeTruthy()
      unmount()
    }
  })
})
