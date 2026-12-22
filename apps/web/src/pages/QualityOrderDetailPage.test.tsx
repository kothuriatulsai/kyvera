import type { ProjectMember, QaResourceCandidate, QualityOrder, UserSummary } from '@kyvera/shared-types'
import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  ALL_SESSIONS,
  adminSession,
  engineeringSession,
  merchandiserSession,
  merchandiserUser,
  pmoSession,
  pmoUser,
  productDesignerSession,
  productDesignerUser,
} from '../test/fixtures'
import { route, stubApi } from '../test/mockApi'
import { renderApp } from '../test/renderApp'

const DETAIL = '/quality-orders/qo1'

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

const QA_LABS: QaResourceCandidate = { id: 'qa1', name: 'Acme QA Labs', isActive: true }

function qualityOrder(overrides: Partial<QualityOrder> = {}): QualityOrder {
  return {
    id: 'qo1',
    code: 'QO-000001',
    projectId: 'p1',
    project: { id: 'p1', code: 'PRJ-000001', name: 'Solar Lantern Proto' },
    protoWorkId: 'pw1',
    protoWork: { id: 'pw1', code: 'PW-000001' },
    status: 'AWAITING_QA',
    currentRound: 1,
    assignedMerchandiserId: merchandiserUser.id,
    assignedMerchandiser: merchandiserUser,
    merchandiserAssignedAt: null,
    merchandiserAssignedById: null,
    merchandiserAssignedBy: null,
    qaResourceId: null,
    qaResource: null,
    qaResourceAssignedAt: null,
    qaResourceAssignedById: null,
    qaResourceAssignedBy: null,
    inspectionResult: null,
    inspectionNotes: null,
    inspectionEnteredAt: null,
    inspectionEnteredById: null,
    inspectionEnteredBy: null,
    attachments: [],
    submittedAt: null,
    submittedById: null,
    submittedBy: null,
    productDesignerDecision: null,
    productDesignerDecidedAt: null,
    productDesignerDecidedById: null,
    productDesignerDecidedBy: null,
    productDesignerNotes: null,
    pmoDecision: null,
    pmoDecidedAt: null,
    pmoDecidedById: null,
    pmoDecidedBy: null,
    pmoNotes: null,
    reworkExpectedReinspectionDate: null,
    completedAt: null,
    createdAt: '2026-09-20T00:00:00.000Z',
    reviewHistory: [],
    updates: [],
    shipping: null,
    ...overrides,
  }
}

function stubDetail(qo: QualityOrder, extra: Parameters<typeof stubApi>[0] = []) {
  return stubApi([...extra, route('GET', DETAIL, { body: qo })])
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

describe('Quality Order detail - status and facts', () => {
  it('shows the code, status, round, and links', async () => {
    stubDetail(qualityOrder())
    renderApp(DETAIL, { session: adminSession })

    await screen.findByRole('heading', { name: 'QO-000001' })
    expect(screen.getByText('(awaiting QA, round 1)')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Solar Lantern Proto' }).getAttribute('href')).toBe('/projects/p1')
    expect(screen.getByRole('link', { name: 'PW-000001' }).getAttribute('href')).toBe('/proto-work/pw1')
    await screen.findByText(merchandiserUser.name, { exact: false })
  })

  it('shows a link to Shipping once it exists', async () => {
    stubDetail(qualityOrder({ status: 'APPROVED', shipping: { id: 'ship1', code: 'SHP-000001', projectId: 'p1', project: { id: 'p1', code: 'PRJ-000001', name: 'Solar Lantern Proto' }, qualityOrderId: 'qo1', qualityOrder: { id: 'qo1', code: 'QO-000001' }, courier: null, trackingNumber: null, expectedDeliveryDate: null, completedAt: null, completedById: null, completedBy: null, createdAt: '2026-10-01T00:00:00.000Z' } }))
    renderApp(DETAIL, { session: adminSession })

    const link = await screen.findByRole('link', { name: 'View SHP-000001' })
    expect(link.getAttribute('href')).toBe('/shipping/ship1')
  })

  it('surfaces the API error message when the Quality Order is not found', async () => {
    stubApi([route('GET', DETAIL, { status: 404, body: { error: 'Quality Order not found' } })])
    renderApp(DETAIL, { session: adminSession })

    expect((await screen.findByRole('alert')).textContent).toBe('Quality Order not found')
  })
})

describe('Assign/reassign QA resource control (step 25)', () => {
  it('is shown to the assigned Merchandiser while AWAITING_QA', async () => {
    stubDetail(qualityOrder(), [route('GET', '/qa-resources/candidates', { body: [QA_LABS] })])
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByRole('heading', { name: 'Assign QA resource' })
  })

  it('is not shown to a different Merchandiser, PMO, or ADMIN', async () => {
    for (const session of [{ token: 'tok-merch2', user: SECOND_MERCHANDISER }, pmoSession, adminSession]) {
      stubDetail(qualityOrder())
      const { unmount } = renderApp(DETAIL, { session })
      await screen.findByRole('heading', { name: 'QO-000001' })
      expect(screen.queryByRole('heading', { name: /QA resource$/ })).toBeNull()
      unmount()
    }
  })

  it('is hidden once SUBMITTED or APPROVED', async () => {
    stubDetail(qualityOrder({ status: 'SUBMITTED', qaResourceId: 'qa1', qaResource: { id: 'qa1', name: 'Acme QA Labs', contactName: null, contactEmail: null, contactPhone: null, isActive: true, createdById: pmoUser.id, createdAt: '2026-09-01T00:00:00.000Z', canDelete: false } }))
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByText('Acme QA Labs')
    expect(screen.queryByRole('heading', { name: /QA resource$/ })).toBeNull()
  })

  it('assigns and reloads', async () => {
    let current = qualityOrder()
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      route('GET', '/qa-resources/candidates', { body: [QA_LABS] }),
      {
        method: 'POST',
        path: '/quality-orders/qo1/qa-resource',
        respond: (request) => {
          const body = request.body as { qaResourceId: string }
          current = { ...current, qaResourceId: body.qaResourceId, qaResource: { id: body.qaResourceId, name: 'Acme QA Labs', contactName: null, contactEmail: null, contactPhone: null, isActive: true, createdById: pmoUser.id, createdAt: '2026-09-01T00:00:00.000Z', canDelete: false } }
          return { status: 201, body: current }
        },
      },
    ])
    renderApp(DETAIL, { session: merchandiserSession })
    await screen.findByRole('heading', { name: 'Assign QA resource' })

    fireEvent.change(screen.getByLabelText('QA resource'), { target: { value: 'qa1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Assign' }))

    await vi.waitFor(() => {
      // Scoped to the <dt> specifically - the picker's own <label> text is
      // also "QA resource", which would otherwise double-match a loose query.
      expect(screen.getByText('QA resource', { selector: 'dt' }).nextElementSibling?.textContent).toContain(
        'Acme QA Labs',
      )
    })
    expect(api.calls.some((c) => c.path === '/quality-orders/qo1/qa-resource' && c.method === 'POST')).toBe(true)
  })
})

describe('Enter inspection result control (step 26)', () => {
  it('is shown to the assigned Merchandiser while AWAITING_QA/INSPECTED/REWORK', async () => {
    for (const status of ['AWAITING_QA', 'INSPECTED', 'REWORK'] as const) {
      stubDetail(qualityOrder({ status }))
      const { unmount } = renderApp(DETAIL, { session: merchandiserSession })
      await screen.findByRole('heading', { name: 'Enter inspection result' })
      unmount()
    }
  })

  it('is hidden once SUBMITTED or APPROVED', async () => {
    stubDetail(qualityOrder({ status: 'SUBMITTED' }))
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByRole('heading', { name: 'QO-000001' })
    expect(screen.queryByRole('heading', { name: 'Enter inspection result' })).toBeNull()
  })

  it('submits a PASS outcome with a report file, multipart', async () => {
    let current = qualityOrder({ qaResourceId: 'qa1' })
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      {
        method: 'POST',
        path: '/quality-orders/qo1/inspection-result',
        respond: (request) => {
          current = { ...current, status: 'INSPECTED', inspectionResult: 'PASS' }
          return { status: 201, body: { ...current, _request: request.body } }
        },
      },
    ])
    renderApp(DETAIL, { session: merchandiserSession })
    await screen.findByRole('heading', { name: 'Enter inspection result' })

    fireEvent.click(screen.getByRole('radio', { name: 'Pass' }))
    const file = new File(['report bytes'], 'report.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('Report file(s) (optional)'), { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: 'Save inspection result' }))

    await vi.waitFor(() => {
      const call = api.calls.find((c) => c.path === '/quality-orders/qo1/inspection-result')
      expect(call?.body).toMatchObject({ outcome: 'PASS', files: { name: 'report.pdf' } })
    })
  })

  it('shows a rework warning when FAIL is selected', async () => {
    stubDetail(qualityOrder({ qaResourceId: 'qa1' }))
    renderApp(DETAIL, { session: merchandiserSession })
    await screen.findByRole('heading', { name: 'Enter inspection result' })

    fireEvent.click(screen.getByRole('radio', { name: 'Fail' }))

    await screen.findByText(/moves this Quality Order straight to rework/)
  })
})

describe('Submit control (step 27)', () => {
  it('is shown only while INSPECTED', async () => {
    stubDetail(qualityOrder({ status: 'INSPECTED' }))
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByRole('heading', { name: 'Submit' })
  })

  it('submits and reloads', async () => {
    let current = qualityOrder({ status: 'INSPECTED' })
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      {
        method: 'POST',
        path: '/quality-orders/qo1/submit',
        respond: () => {
          current = { ...current, status: 'SUBMITTED' }
          return { status: 201, body: current }
        },
      },
    ])
    renderApp(DETAIL, { session: merchandiserSession })
    await screen.findByRole('button', { name: 'Submit for approval' })

    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit for approval' }))

    await vi.waitFor(() => {
      expect(api.calls.some((c) => c.path === '/quality-orders/qo1/submit' && c.method === 'POST')).toBe(true)
    })
    await screen.findByText('(submitted, round 1)')
  })
})

describe('Decision control (§13 dual sign-off)', () => {
  const submitted = qualityOrder({ status: 'SUBMITTED' })

  it.each([
    ['PRODUCT_DESIGNER', productDesignerSession],
    ['PMO', pmoSession],
  ] as const)('is shown to %s while their own decision is empty', async (_role, session) => {
    stubDetail(submitted)
    renderApp(DETAIL, { session })

    await screen.findByRole('heading', { name: 'Decision' })
  })

  it('is not shown to ADMIN - no carve-out (ADR 0009)', async () => {
    stubDetail(submitted)
    renderApp(DETAIL, { session: adminSession })

    await screen.findByRole('heading', { name: 'QO-000001' })
    expect(screen.queryByRole('heading', { name: 'Decision' })).toBeNull()
  })

  it('is not shown once PRODUCT_DESIGNER has already decided', async () => {
    stubDetail(qualityOrder({ status: 'SUBMITTED', productDesignerDecision: 'APPROVED', productDesignerDecidedBy: productDesignerUser, productDesignerDecidedAt: '2026-10-01T00:00:00.000Z' }))
    renderApp(DETAIL, { session: productDesignerSession })

    await screen.findByText('APPROVED', { exact: false })
    expect(screen.queryByRole('heading', { name: 'Decision' })).toBeNull()
  })

  it('requires notes when rejecting', async () => {
    stubDetail(submitted)
    renderApp(DETAIL, { session: pmoSession })
    await screen.findByRole('heading', { name: 'Decision' })

    fireEvent.click(screen.getByRole('radio', { name: 'Rejected' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    const dialog = await screen.findByRole('dialog')

    expect((within(dialog).getByRole('button', { name: 'Reject' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('approves and reloads', async () => {
    let current = submitted
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      {
        method: 'POST',
        path: '/quality-orders/qo1/decision',
        respond: () => {
          current = { ...current, pmoDecision: 'APPROVED', pmoDecidedBy: pmoUser, pmoDecidedAt: '2026-10-05T00:00:00.000Z' }
          return { status: 201, body: current }
        },
      },
    ])
    renderApp(DETAIL, { session: pmoSession })
    await screen.findByRole('heading', { name: 'Decision' })

    fireEvent.click(screen.getByRole('radio', { name: 'Approved' }))
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }))

    await vi.waitFor(() => {
      expect(api.calls.some((c) => c.path === '/quality-orders/qo1/decision' && c.method === 'POST')).toBe(true)
    })
  })
})

describe('Rework re-inspection date control (point 2b, SOP silent)', () => {
  it('is shown only while REWORK, to the assigned Merchandiser', async () => {
    stubDetail(qualityOrder({ status: 'REWORK' }))
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByRole('heading', { name: 'Expected re-inspection date' })
  })

  it('is not shown while AWAITING_QA', async () => {
    stubDetail(qualityOrder({ status: 'AWAITING_QA' }))
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByRole('heading', { name: 'Enter inspection result' })
    expect(screen.queryByRole('heading', { name: 'Expected re-inspection date' })).toBeNull()
  })

  it('rejects a typed-in past date without submitting it', async () => {
    const api = stubApi([
      route('GET', DETAIL, { body: qualityOrder({ status: 'REWORK' }) }),
      // AssignQaResourceControl also renders during REWORK (step 25's own
      // reassign window) - without this, its own failed fetch would render
      // a second, unrelated alert.
      route('GET', '/qa-resources/candidates', { body: [QA_LABS] }),
    ])
    renderApp(DETAIL, { session: merchandiserSession })
    await screen.findByRole('heading', { name: 'Expected re-inspection date' })

    fireEvent.change(screen.getByLabelText('Re-inspection date'), { target: { value: '2020-01-01' } })

    const alert = await screen.findByText(/future/)
    expect(alert.textContent).toMatch(/future/)
    expect(api.calls.some((c) => c.path === '/quality-orders/qo1/rework/reinspection-date')).toBe(false)
  })
})

describe('Updates thread (Merchandiser only, unlike Proto Work)', () => {
  it('the assigned Merchandiser may post', async () => {
    stubDetail(qualityOrder())
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByLabelText('Add an update')
  })

  it.each(['PMO', 'ENGINEERING', 'ADMIN'] as const)('%s may not post (no carve-in, unlike Proto Work)', async (role) => {
    const sessions = { PMO: pmoSession, ENGINEERING: engineeringSession, ADMIN: adminSession }
    stubDetail(qualityOrder())
    renderApp(DETAIL, { session: sessions[role as keyof typeof sessions] })

    await screen.findByText('No updates yet.')
    expect(screen.queryByLabelText('Add an update')).toBeNull()
  })

  it('is read-only once APPROVED, even for the assignee', async () => {
    stubDetail(qualityOrder({ status: 'APPROVED', completedAt: '2026-10-05T00:00:00.000Z' }))
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByText('(approved, round 1)')
    expect(screen.queryByLabelText('Add an update')).toBeNull()
  })
})

describe('Reassign merchandiser control (ADR 0020 point 4)', () => {
  it.each(['PMO', 'ADMIN'] as const)('is shown to %s at any status, including APPROVED', async (role) => {
    const sessions = { PMO: pmoSession, ADMIN: adminSession }
    stubDetail(qualityOrder({ status: 'APPROVED' }), [route('GET', '/projects/p1/members', { body: [memberOf(merchandiserUser)] })])
    renderApp(DETAIL, { session: sessions[role] })

    await screen.findByRole('heading', { name: 'Reassign merchandiser' })
  })

  it('is not shown to the assigned Merchandiser or Product Designer', async () => {
    for (const session of [merchandiserSession, productDesignerSession]) {
      stubDetail(qualityOrder())
      const { unmount } = renderApp(DETAIL, { session })
      await screen.findByRole('heading', { name: 'QO-000001' })
      expect(screen.queryByRole('heading', { name: 'Reassign merchandiser' })).toBeNull()
      unmount()
    }
  })

  it('reassigns and reloads', async () => {
    let current = qualityOrder()
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      route('GET', '/projects/p1/members', { body: [memberOf(merchandiserUser), memberOf(SECOND_MERCHANDISER)] }),
      {
        method: 'POST',
        path: '/quality-orders/qo1/reassign-merchandiser',
        respond: (request) => {
          const body = request.body as { merchandiserId: string }
          current = { ...current, assignedMerchandiserId: body.merchandiserId, assignedMerchandiser: SECOND_MERCHANDISER, merchandiserAssignedAt: '2026-10-10T00:00:00.000Z', merchandiserAssignedBy: pmoUser, merchandiserAssignedById: pmoUser.id }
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

    await vi.waitFor(() => {
      expect(screen.getByText('Assigned to').nextElementSibling?.textContent).toContain(SECOND_MERCHANDISER.name)
    })
    expect(api.calls.some((c) => c.path === '/quality-orders/qo1/reassign-merchandiser' && c.method === 'POST')).toBe(true)
  })
})

describe('Rework history (point 2b: nothing is lost)', () => {
  it('shows every past round, including a superseded APPROVED decision', async () => {
    stubDetail(
      qualityOrder({
        currentRound: 2,
        reviewHistory: [
          {
            id: 'hist1',
            qualityOrderId: 'qo1',
            roundNumber: 1,
            qaResourceId: 'qa1',
            qaResource: { id: 'qa1', name: 'Acme QA Labs', contactName: null, contactEmail: null, contactPhone: null, isActive: true, createdById: pmoUser.id, createdAt: '2026-09-01T00:00:00.000Z', canDelete: false },
            qaResourceAssignedAt: '2026-09-02T00:00:00.000Z',
            qaResourceAssignedById: merchandiserUser.id,
            qaResourceAssignedBy: merchandiserUser,
            inspectionResult: 'PASS',
            inspectionNotes: 'Looked fine',
            inspectionEnteredAt: '2026-09-03T00:00:00.000Z',
            inspectionEnteredById: merchandiserUser.id,
            inspectionEnteredBy: merchandiserUser,
            attachments: [],
            submittedAt: '2026-09-04T00:00:00.000Z',
            submittedById: merchandiserUser.id,
            submittedBy: merchandiserUser,
            productDesignerDecision: 'APPROVED',
            productDesignerDecidedAt: '2026-09-05T00:00:00.000Z',
            productDesignerDecidedById: productDesignerUser.id,
            productDesignerDecidedBy: productDesignerUser,
            productDesignerNotes: null,
            pmoDecision: 'REJECTED',
            pmoDecidedAt: '2026-09-06T00:00:00.000Z',
            pmoDecidedById: pmoUser.id,
            pmoDecidedBy: pmoUser,
            pmoNotes: 'Packaging damaged',
            reworkExpectedReinspectionDate: null,
            reworkTrigger: 'PMO_REJECTED',
            reworkReason: 'Packaging damaged',
            reworkClosedAt: '2026-09-06T00:00:00.000Z',
            reworkClosedById: pmoUser.id,
            reworkClosedBy: pmoUser,
          },
        ],
      }),
    )
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText('Round 1', { exact: false })
    expect(screen.getByText('Rejected by PMO', { exact: false })).toBeTruthy()
    expect(screen.getByText('Packaging damaged')).toBeTruthy()
    expect(screen.getByText(/Product Designer: APPROVED/)).toBeTruthy()
    expect(screen.getByText(/PMO: REJECTED/)).toBeTruthy()
  })

  it('says so when there is no earlier round', async () => {
    stubDetail(qualityOrder())
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText('No earlier rounds.')
  })
})

describe('Non-member visibility', () => {
  it.each(ALL_SESSIONS)('404s for $user.role when not a Project member', async (session) => {
    stubApi([route('GET', DETAIL, { status: 404, body: { error: 'Quality Order qo1 not found' } })])
    renderApp(DETAIL, { session })

    expect((await screen.findByRole('alert')).textContent).toBe('Quality Order qo1 not found')
  })
})
