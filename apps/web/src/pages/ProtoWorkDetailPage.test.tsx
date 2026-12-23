import type { ManufacturerMaster, ProjectMember, ProtoRequest, ProtoWork, UserRole, UserSummary } from '@kyvera/shared-types'
import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  ALL_SESSIONS,
  adminSession,
  engineeringSession,
  financeSession,
  managementSession,
  merchandiserSession,
  merchandiserUser,
  pmoSession,
  pmoUser,
  productDesignerSession,
} from '../test/fixtures'
import { route, stubApi } from '../test/mockApi'
import { renderApp } from '../test/renderApp'

const DETAIL = '/proto-work/pw1'

const SECOND_MERCHANDISER: UserSummary = {
  id: 'u-merch-2',
  name: 'Milo Secondary',
  email: 'merch2@kyvera.dev',
  role: 'MERCHANDISER',
  isActive: true,
  mustChangePassword: false,
  createdAt: '2026-09-01T00:00:00.000Z',
  canDelete: false,
}

const MANUFACTURER: ManufacturerMaster = {
  id: 'm1',
  name: 'Acme Fabrication',
  contactName: null,
  contactEmail: null,
  contactPhone: null,
  isActive: true,
  createdById: pmoUser.id,
  createdAt: '2026-09-01T00:00:00.000Z',
  canDelete: false,
}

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

function protoRequest(overrides: Partial<ProtoRequest> = {}): ProtoRequest {
  return {
    id: 'proto1',
    code: 'PR-000001',
    projectId: 'p1',
    project: { id: 'p1', code: 'PRJ-000001', name: 'Solar Lantern Proto' },
    techPackVersionId: 'v1',
    techPackVersion: {
      id: 'v1',
      versionNumber: 1,
      techPack: { id: 'tp1', code: 'TP-000001' },
      attachments: [],
      approval: null,
    },
    manufacturerId: MANUFACTURER.id,
    manufacturer: MANUFACTURER,
    manufacturerAssignedAt: '2026-09-12T00:00:00.000Z',
    manufacturerAssignedById: pmoUser.id,
    manufacturerAssignedBy: pmoUser,
    commercialNotes: null,
    poAttachment: null,
    agreedDeliveryDate: '2027-01-15T00:00:00.000Z',
    confirmationNote: null,
    confirmedAt: '2026-09-13T00:00:00.000Z',
    confirmedById: pmoUser.id,
    confirmedBy: pmoUser,
    protoWork: { id: 'pw1', code: 'PW-000001', status: 'QUEUED' },
    createdAt: '2026-09-10T00:00:00.000Z',
    ...overrides,
  }
}

function stubDetail(pw: ProtoWork, pr: ProtoRequest = protoRequest(), extra: Parameters<typeof stubApi>[0] = []) {
  return stubApi([
    ...extra,
    route('GET', DETAIL, { body: pw }),
    route('GET', `/proto-requests/${pw.protoRequestId}`, { body: pr }),
    // ADR 0020: the "View QO-..." cross-link's own lookup - empty by
    // default (no Quality Order exists until this Proto Work completes);
    // tests covering the link itself stub this route explicitly instead.
    route('GET', /^\/quality-orders/, { body: [] }),
  ])
}

function memberOf(user: UserSummary): ProjectMember {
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

describe('Proto Work detail - status and facts', () => {
  it('shows the code, status, links, and manufacturer/delivery-date facts', async () => {
    stubDetail(protoWork())
    renderApp(DETAIL, { session: adminSession })

    await screen.findByRole('heading', { name: 'PW-000001' })
    expect(screen.getByText('(queued)')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Solar Lantern Proto' }).getAttribute('href')).toBe('/projects/p1')
    expect(screen.getByRole('link', { name: 'PR-000001' }).getAttribute('href')).toBe('/proto-requests/proto1')
    expect(screen.getByText('Acme Fabrication')).toBeTruthy()
    expect(screen.queryByText('Inactive')).toBeNull()
    await screen.findByText('Not yet assigned.')
  })

  it('marks a since-deactivated manufacturer Inactive', async () => {
    stubDetail(protoWork(), protoRequest({ manufacturer: { ...MANUFACTURER, isActive: false } }))
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText('Acme Fabrication')
    await screen.findByText('Inactive')
  })

  it('shows who is assigned and when, once assigned', async () => {
    stubDetail(
      protoWork({ status: 'ASSIGNED', assignedMerchandiserId: merchandiserUser.id, assignedMerchandiser: merchandiserUser, assignedAt: '2026-09-14T00:00:00.000Z' }),
    )
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText(merchandiserUser.name, { exact: false })
  })

  it('shows the current delivery date separately from the agreed one once reconfirmed', async () => {
    stubDetail(protoWork({ currentDeliveryDate: '2027-02-01T00:00:00.000Z' }))
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText(/Jan 15, 2027/) // agreed
    await screen.findByText(/Feb 1, 2027/) // current
  })

  it('shows delivery-confirmation history, newest first as given', async () => {
    stubDetail(
      protoWork({
        deliveryConfirmations: [
          {
            id: 'c2',
            protoWorkId: 'pw1',
            deliveryDate: '2027-02-01T00:00:00.000Z',
            confirmedById: merchandiserUser.id,
            confirmedBy: merchandiserUser,
            notes: 'manufacturer slipped',
            confirmedAt: '2026-09-20T00:00:00.000Z',
          },
        ],
      }),
    )
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText('manufacturer slipped')
    expect(screen.getByText(merchandiserUser.name, { exact: false })).toBeTruthy()
  })

  it('shows who completed it and when, once completed', async () => {
    stubDetail(protoWork({ status: 'COMPLETED', completedAt: '2026-09-25T00:00:00.000Z', completedById: merchandiserUser.id, completedBy: merchandiserUser }))
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText('Completed')
    expect(screen.getByText(`${merchandiserUser.name} · Sep 25, 2026`)).toBeTruthy()
  })

  // ADR 0020: found client-side (ProtoWork's own response has no
  // qualityOrder field) from the Project's Quality Order list.
  it('links to its auto-created Quality Order, once one exists', async () => {
    stubApi([
      route('GET', DETAIL, { body: protoWork({ status: 'COMPLETED' }) }),
      route('GET', '/proto-requests/proto1', { body: protoRequest() }),
      route('GET', '/quality-orders', {
        body: [
          {
            id: 'qo1',
            code: 'QO-000001',
            projectId: 'p1',
            protoWorkId: 'pw1',
          },
        ],
      }),
    ])
    renderApp(DETAIL, { session: adminSession })

    const link = await screen.findByRole('link', { name: 'View QO-000001' })
    expect(link.getAttribute('href')).toBe('/quality-orders/qo1')
  })

  it('shows no Quality Order link before the Proto Work completes', async () => {
    stubDetail(protoWork())
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText('Not yet assigned.')
    expect(screen.queryByRole('link', { name: /^View QO-/ })).toBeNull()
  })

  it('surfaces the API error message when the Proto Work is not found', async () => {
    stubApi([route('GET', DETAIL, { status: 404, body: { error: 'Proto Work not found' } })])
    renderApp(DETAIL, { session: adminSession })

    expect((await screen.findByRole('alert')).textContent).toBe('Proto Work not found')
  })
})

describe('Assign/reassign merchandiser control', () => {
  it.each(['PMO', 'ADMIN'] as UserRole[])('is shown to %s while queued or assigned', async (role) => {
    const session = role === 'PMO' ? pmoSession : adminSession
    stubDetail(protoWork(), protoRequest(), [
      route('GET', '/projects/p1/members', { body: [memberOf(merchandiserUser)] }),
      route('GET', '/proto-work', { body: [] }),
    ])
    renderApp(DETAIL, { session })

    const heading = await screen.findByRole('heading', { name: 'Assign merchandiser' })
    // The workload count (ADR 0015 step 20, "considering workload") shows
    // up right in the option text.
    expect(heading.parentElement?.textContent).toContain(`${merchandiserUser.name} (0 in progress)`)
  })

  it.each(ALL_SESSIONS.filter((s) => s.user.role !== 'PMO' && s.user.role !== 'ADMIN'))(
    'is not shown to $user.role',
    async (session) => {
      stubDetail(protoWork())
      renderApp(DETAIL, { session })

      await screen.findByRole('heading', { name: 'PW-000001' })
      expect(screen.queryByRole('heading', { name: /manufacturer$/ })).toBeNull()
    },
  )

  it('is hidden once completed, even for PMO/ADMIN', async () => {
    stubDetail(protoWork({ status: 'COMPLETED', completedAt: '2026-09-25T00:00:00.000Z', completedById: merchandiserUser.id, completedBy: merchandiserUser }))
    renderApp(DETAIL, { session: pmoSession })

    await screen.findByText('Completed')
    expect(screen.queryByRole('heading', { name: /manufacturer$/ })).toBeNull()
  })

  it('reassigns and reloads on success', async () => {
    // Stateful GET, like the other "...and reloads" tests in this file -
    // a static one can't actually show the reassignment landing, and
    // waiting only on `api.calls` (not a DOM change) lets the test return
    // before its own reload settles, leaving a dangling fetch that can
    // resolve into a *later* test's mock instead (found via a real,
    // order-dependent failure - not a hypothetical).
    let current = protoWork({
      status: 'ASSIGNED',
      assignedMerchandiserId: merchandiserUser.id,
      assignedMerchandiser: merchandiserUser,
    })
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      route('GET', '/proto-requests/proto1', { body: protoRequest() }),
      route('GET', '/projects/p1/members', { body: [memberOf(merchandiserUser), memberOf(SECOND_MERCHANDISER)] }),
      route('GET', '/proto-work', { body: [] }),
      route('GET', /^\/quality-orders/, { body: [] }),
      {
        method: 'POST',
        path: '/proto-work/pw1/assign',
        respond: () => {
          current = { ...current, assignedMerchandiserId: SECOND_MERCHANDISER.id, assignedMerchandiser: SECOND_MERCHANDISER }
          return { status: 201, body: current }
        },
      },
    ])
    renderApp(DETAIL, { session: pmoSession })
    await screen.findByRole('heading', { name: 'Reassign merchandiser' })

    fireEvent.change(screen.getByLabelText('Merchandiser'), { target: { value: SECOND_MERCHANDISER.id } })
    fireEvent.click(screen.getByRole('button', { name: 'Reassign' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reassign' }))

    // Waits for the reloaded "Assigned to" fact to actually reflect the
    // reassignment, not just for the POST call to have fired - so the test
    // doesn't return (and unmount) before its own reload has settled. Scoped
    // to the fact's own <dd> (not a loose text search) - the picker's own
    // <option> for this merchandiser is in the DOM too and would otherwise
    // double-match.
    await vi.waitFor(() => {
      expect(screen.getByText('Assigned to').nextElementSibling?.textContent).toContain(SECOND_MERCHANDISER.name)
    })
    expect(api.calls.some((c) => c.path === '/proto-work/pw1/assign' && c.method === 'POST')).toBe(true)
  })
})

describe('Reconfirm delivery date control (ADR 0015 point 7, no ADMIN carve-in)', () => {
  const assignedToMerchandiser = protoWork({
    status: 'ASSIGNED',
    assignedMerchandiserId: merchandiserUser.id,
    assignedMerchandiser: merchandiserUser,
  })

  it('is shown to the assigned Merchandiser', async () => {
    stubDetail(assignedToMerchandiser)
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByRole('heading', { name: 'Reconfirm delivery date' })
  })

  it('is not shown to a different Merchandiser who is only a Project member', async () => {
    stubDetail(assignedToMerchandiser)
    renderApp(DETAIL, {
      session: { token: 'tok-merch2', user: SECOND_MERCHANDISER },
    })

    await screen.findByText(merchandiserUser.name, { exact: false })
    expect(screen.queryByRole('heading', { name: 'Reconfirm delivery date' })).toBeNull()
  })

  it('is not shown to ADMIN - no carve-in on this gate', async () => {
    stubDetail(assignedToMerchandiser)
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText(merchandiserUser.name, { exact: false })
    expect(screen.queryByRole('heading', { name: 'Reconfirm delivery date' })).toBeNull()
  })

  it('is not shown once completed, even to the assignee', async () => {
    stubDetail(
      protoWork({
        status: 'COMPLETED',
        assignedMerchandiserId: merchandiserUser.id,
        assignedMerchandiser: merchandiserUser,
        completedAt: '2026-09-25T00:00:00.000Z',
        completedById: merchandiserUser.id,
        completedBy: merchandiserUser,
      }),
    )
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByText('Completed')
    expect(screen.queryByRole('heading', { name: 'Reconfirm delivery date' })).toBeNull()
  })

  it('submits and reloads', async () => {
    let current = assignedToMerchandiser
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      route('GET', '/proto-requests/proto1', { body: protoRequest() }),
      route('GET', /^\/quality-orders/, { body: [] }),
      {
        method: 'POST',
        path: '/proto-work/pw1/delivery-confirmations',
        respond: (request) => {
          const body = request.body as { deliveryDate: string; notes?: string }
          current = {
            ...current,
            currentDeliveryDate: body.deliveryDate,
            deliveryConfirmations: [
              {
                id: 'c1',
                protoWorkId: 'pw1',
                deliveryDate: body.deliveryDate,
                confirmedById: merchandiserUser.id,
                confirmedBy: merchandiserUser,
                notes: body.notes ?? null,
                confirmedAt: '2026-09-20T00:00:00.000Z',
              },
            ],
          }
          return { status: 201, body: current }
        },
      },
    ])
    renderApp(DETAIL, { session: merchandiserSession })
    await screen.findByRole('heading', { name: 'Reconfirm delivery date' })

    fireEvent.change(screen.getByLabelText('Delivery date'), { target: { value: '2027-02-10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reconfirm' }))

    await vi.waitFor(() => {
      expect(api.calls.find((c) => c.path === '/proto-work/pw1/delivery-confirmations')?.body).toEqual({
        deliveryDate: '2027-02-10',
      })
    })
    // Appears twice once reloaded: the current-delivery-date fact, and the new history entry.
    await vi.waitFor(() => expect(screen.getAllByText(/Feb 10, 2027/).length).toBeGreaterThanOrEqual(2))
  })

  // U4: the picker UX half - the API's own rejection (apps/api's
  // protoWork.test.ts) is the check that actually matters.
  it('rejects a typed-in past delivery date without submitting it', async () => {
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: assignedToMerchandiser }) },
      route('GET', '/proto-requests/proto1', { body: protoRequest() }),
      route('GET', /^\/quality-orders/, { body: [] }),
    ])
    renderApp(DETAIL, { session: merchandiserSession })
    await screen.findByRole('heading', { name: 'Reconfirm delivery date' })

    const input = screen.getByLabelText('Delivery date') as HTMLInputElement
    expect(input.min).not.toBe('')

    fireEvent.change(input, { target: { value: '2020-01-01' } })

    expect((await screen.findByRole('alert')).textContent).toMatch(/future/)
    expect(input.value).toBe('')
    expect((screen.getByRole('button', { name: 'Reconfirm' }) as HTMLButtonElement).disabled).toBe(true)
    expect(api.calls.some((c) => c.path === '/proto-work/pw1/delivery-confirmations')).toBe(false)
  })
})

describe('Updates thread', () => {
  const assignedToMerchandiser = protoWork({
    status: 'ASSIGNED',
    assignedMerchandiserId: merchandiserUser.id,
    assignedMerchandiser: merchandiserUser,
  })

  it.each(['PMO', 'ENGINEERING'] as UserRole[])('%s may post, with no ownership restriction', async (role) => {
    const session = role === 'PMO' ? pmoSession : engineeringSession
    stubDetail(assignedToMerchandiser)
    renderApp(DETAIL, { session })

    await screen.findByLabelText('Add an update')
  })

  it('the assigned Merchandiser may post', async () => {
    stubDetail(assignedToMerchandiser)
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByLabelText('Add an update')
  })

  it('a different Merchandiser who is only a Project member may not post', async () => {
    stubDetail(assignedToMerchandiser)
    renderApp(DETAIL, { session: { token: 'tok-merch2', user: SECOND_MERCHANDISER } })

    await screen.findByText('No updates yet.')
    expect(screen.queryByLabelText('Add an update')).toBeNull()
  })

  it.each(['FINANCE', 'PRODUCT_DESIGNER', 'MANAGEMENT', 'ADMIN'] as UserRole[])('%s may not post', async (role) => {
    const sessions = { FINANCE: financeSession, PRODUCT_DESIGNER: productDesignerSession, MANAGEMENT: managementSession, ADMIN: adminSession }
    stubDetail(assignedToMerchandiser)
    renderApp(DETAIL, { session: sessions[role as keyof typeof sessions] })

    await screen.findByText('No updates yet.')
    expect(screen.queryByLabelText('Add an update')).toBeNull()
  })

  it('is read-only for everyone once completed', async () => {
    stubDetail(
      protoWork({
        status: 'COMPLETED',
        assignedMerchandiserId: merchandiserUser.id,
        assignedMerchandiser: merchandiserUser,
        completedAt: '2026-09-25T00:00:00.000Z',
        completedById: merchandiserUser.id,
        completedBy: merchandiserUser,
      }),
    )
    renderApp(DETAIL, { session: pmoSession })

    await screen.findByText('Completed')
    expect(screen.queryByLabelText('Add an update')).toBeNull()
  })

  it('posts and reloads', async () => {
    let current = assignedToMerchandiser
    stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      route('GET', '/proto-requests/proto1', { body: protoRequest() }),
      route('GET', /^\/quality-orders/, { body: [] }),
      {
        method: 'POST',
        path: '/proto-work/pw1/updates',
        respond: (request) => {
          const body = request.body as { body: string }
          current = {
            ...current,
            updates: [
              { id: 'u1', protoWorkId: 'pw1', authorId: pmoUser.id, author: pmoUser, body: body.body, createdAt: '2026-09-20T00:00:00.000Z' },
            ],
          }
          return { status: 201, body: current }
        },
      },
    ])
    renderApp(DETAIL, { session: pmoSession })
    await screen.findByLabelText('Add an update')

    fireEvent.change(screen.getByLabelText('Add an update'), { target: { value: 'production started' } })
    fireEvent.click(screen.getByRole('button', { name: 'Post update' }))

    await screen.findByText('production started')
  })
})

describe('Complete control', () => {
  const assignedToMerchandiser = protoWork({
    status: 'ASSIGNED',
    assignedMerchandiserId: merchandiserUser.id,
    assignedMerchandiser: merchandiserUser,
  })

  it('is shown to the assigned Merchandiser once assigned', async () => {
    stubDetail(assignedToMerchandiser)
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByRole('heading', { name: 'Complete' })
  })

  it('is not shown while still queued (nobody assigned yet)', async () => {
    stubDetail(protoWork())
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByText('Not yet assigned.')
    expect(screen.queryByRole('heading', { name: 'Complete' })).toBeNull()
  })

  it('is not shown to ADMIN - no carve-in on this gate', async () => {
    stubDetail(assignedToMerchandiser)
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText(merchandiserUser.name, { exact: false })
    expect(screen.queryByRole('heading', { name: 'Complete' })).toBeNull()
  })

  it('is not shown to a different Merchandiser', async () => {
    stubDetail(assignedToMerchandiser)
    renderApp(DETAIL, { session: { token: 'tok-merch2', user: SECOND_MERCHANDISER } })

    await screen.findByText(merchandiserUser.name, { exact: false })
    expect(screen.queryByRole('heading', { name: 'Complete' })).toBeNull()
  })

  it('completes and reloads', async () => {
    let current = assignedToMerchandiser
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      route('GET', '/proto-requests/proto1', { body: protoRequest() }),
      route('GET', /^\/quality-orders/, { body: [] }),
      {
        method: 'POST',
        path: '/proto-work/pw1/complete',
        respond: () => {
          current = protoWork({
            status: 'COMPLETED',
            assignedMerchandiserId: merchandiserUser.id,
            assignedMerchandiser: merchandiserUser,
            completedAt: '2026-09-25T00:00:00.000Z',
            completedById: merchandiserUser.id,
            completedBy: merchandiserUser,
          })
          return { status: 201, body: current }
        },
      },
    ])
    renderApp(DETAIL, { session: merchandiserSession })
    await screen.findByRole('button', { name: 'Mark complete' })

    fireEvent.click(screen.getByRole('button', { name: 'Mark complete' }))
    const dialog = await screen.findByRole('dialog')
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false) // still waiting on the confirm
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark complete' }))

    await vi.waitFor(() => {
      expect(api.calls.some((c) => c.path === '/proto-work/pw1/complete' && c.method === 'POST')).toBe(true)
    })
    await screen.findByText('Completed')
  })

  it('surfaces a server error', async () => {
    stubDetail(assignedToMerchandiser, protoRequest(), [
      route('POST', '/proto-work/pw1/complete', { status: 409, body: { error: 'Proto Work PW-000001 is already completed' } }),
    ])
    renderApp(DETAIL, { session: merchandiserSession })
    await screen.findByRole('button', { name: 'Mark complete' })

    fireEvent.click(screen.getByRole('button', { name: 'Mark complete' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark complete' }))

    expect((await screen.findByRole('alert')).textContent).toBe('Proto Work PW-000001 is already completed')
  })
})
