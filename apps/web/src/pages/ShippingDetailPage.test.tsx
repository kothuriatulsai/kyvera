import type { QualityOrder, Shipping, UserSummary } from '@kyvera/shared-types'
import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { adminSession, merchandiserSession, merchandiserUser, pmoSession, productDesignerSession } from '../test/fixtures'
import { route, stubApi } from '../test/mockApi'
import { renderApp } from '../test/renderApp'

const DETAIL = '/shipping/ship1'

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

function shipping(overrides: Partial<Shipping> = {}): Shipping {
  return {
    id: 'ship1',
    code: 'SHP-000001',
    projectId: 'p1',
    project: { id: 'p1', code: 'PRJ-000001', name: 'Solar Lantern Proto' },
    qualityOrderId: 'qo1',
    qualityOrder: { id: 'qo1', code: 'QO-000001' },
    courier: null,
    trackingNumber: null,
    expectedDeliveryDate: null,
    completedAt: null,
    completedById: null,
    completedBy: null,
    createdAt: '2026-10-05T00:00:00.000Z',
    ...overrides,
  }
}

function qualityOrder(overrides: Partial<QualityOrder> = {}): QualityOrder {
  return {
    id: 'qo1',
    code: 'QO-000001',
    projectId: 'p1',
    project: { id: 'p1', code: 'PRJ-000001', name: 'Solar Lantern Proto' },
    protoWorkId: 'pw1',
    protoWork: { id: 'pw1', code: 'PW-000001' },
    status: 'APPROVED',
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
    inspectionResult: 'PASS',
    inspectionNotes: null,
    inspectionEnteredAt: null,
    inspectionEnteredById: null,
    inspectionEnteredBy: null,
    attachments: [],
    submittedAt: null,
    submittedById: null,
    submittedBy: null,
    productDesignerDecision: 'APPROVED',
    productDesignerDecidedAt: null,
    productDesignerDecidedById: null,
    productDesignerDecidedBy: null,
    productDesignerNotes: null,
    pmoDecision: 'APPROVED',
    pmoDecidedAt: null,
    pmoDecidedById: null,
    pmoDecidedBy: null,
    pmoNotes: null,
    reworkExpectedReinspectionDate: null,
    completedAt: '2026-10-05T00:00:00.000Z',
    createdAt: '2026-09-20T00:00:00.000Z',
    reviewHistory: [],
    updates: [],
    shipping: shipping(),
    ...overrides,
  }
}

function stubDetail(ship: Shipping, qo: QualityOrder = qualityOrder(), extra: Parameters<typeof stubApi>[0] = []) {
  return stubApi([...extra, route('GET', DETAIL, { body: ship }), route('GET', '/quality-orders/qo1', { body: qo })])
}

describe('Shipping detail - status and facts', () => {
  it('shows the code, pending status, and links', async () => {
    stubDetail(shipping())
    renderApp(DETAIL, { session: adminSession })

    await screen.findByRole('heading', { name: 'SHP-000001' })
    expect(screen.getByText('(pending)')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Solar Lantern Proto' }).getAttribute('href')).toBe('/projects/p1')
    expect(screen.getByRole('link', { name: 'QO-000001' }).getAttribute('href')).toBe('/quality-orders/qo1')
  })

  it('shows courier/tracking/expected delivery date and who completed it, once completed', async () => {
    stubDetail(
      shipping({
        courier: 'DHL',
        trackingNumber: 'TRACK-1',
        expectedDeliveryDate: '2027-03-01T00:00:00.000Z',
        completedAt: '2026-10-06T00:00:00.000Z',
        completedById: merchandiserUser.id,
        completedBy: merchandiserUser,
      }),
    )
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText('(completed)')
    expect(screen.getByText('DHL')).toBeTruthy()
    expect(screen.getByText('TRACK-1')).toBeTruthy()
    expect(screen.getByText(/Mar 1, 2027/)).toBeTruthy()
    expect(screen.getByText(merchandiserUser.name, { exact: false })).toBeTruthy()
  })

  it('surfaces the API error message when Shipping is not found', async () => {
    stubApi([route('GET', DETAIL, { status: 404, body: { error: 'Shipping not found' } })])
    renderApp(DETAIL, { session: adminSession })

    expect((await screen.findByRole('alert')).textContent).toBe('Shipping not found')
  })
})

describe('Complete shipping control (step 29)', () => {
  it('is shown to the assigned Merchandiser (read through its Quality Order) while pending', async () => {
    stubDetail(shipping())
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByRole('heading', { name: 'Complete shipping' })
  })

  it('is not shown to PMO, ADMIN, or Product Designer - Shipping has no ownership column of its own', async () => {
    for (const session of [pmoSession, adminSession, productDesignerSession]) {
      stubDetail(shipping())
      const { unmount } = renderApp(DETAIL, { session })
      await screen.findByRole('heading', { name: 'SHP-000001' })
      expect(screen.queryByRole('heading', { name: 'Complete shipping' })).toBeNull()
      unmount()
    }
  })

  it('is not shown to a different Merchandiser', async () => {
    stubDetail(shipping())
    renderApp(DETAIL, { session: { token: 'tok-merch2', user: SECOND_MERCHANDISER } })

    await screen.findByRole('heading', { name: 'SHP-000001' })
    expect(screen.queryByRole('heading', { name: 'Complete shipping' })).toBeNull()
  })

  it('is hidden once already completed, even for the assignee', async () => {
    stubDetail(shipping({ completedAt: '2026-10-06T00:00:00.000Z', completedById: merchandiserUser.id, completedBy: merchandiserUser }))
    renderApp(DETAIL, { session: merchandiserSession })

    await screen.findByText('(completed)')
    expect(screen.queryByRole('heading', { name: 'Complete shipping' })).toBeNull()
  })

  it('rejects a past expected delivery date without submitting it', async () => {
    const api = stubDetail(shipping())
    renderApp(DETAIL, { session: merchandiserSession })
    await screen.findByRole('heading', { name: 'Complete shipping' })

    fireEvent.change(screen.getByLabelText('Expected delivery date'), { target: { value: '2020-01-01' } })

    expect((await screen.findByRole('alert')).textContent).toMatch(/future/)
    expect(api.calls.some((c) => c.path === '/shipping/ship1/complete')).toBe(false)
  })

  it('completes and reloads', async () => {
    let current = shipping()
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      route('GET', '/quality-orders/qo1', { body: qualityOrder() }),
      {
        method: 'POST',
        path: '/shipping/ship1/complete',
        respond: (request) => {
          const body = request.body as { courier: string; trackingNumber: string; expectedDeliveryDate: string }
          current = {
            ...current,
            courier: body.courier,
            trackingNumber: body.trackingNumber,
            expectedDeliveryDate: body.expectedDeliveryDate,
            completedAt: '2026-10-06T00:00:00.000Z',
            completedById: merchandiserUser.id,
            completedBy: merchandiserUser,
          }
          return { status: 201, body: current }
        },
      },
    ])
    renderApp(DETAIL, { session: merchandiserSession })
    await screen.findByRole('heading', { name: 'Complete shipping' })

    fireEvent.change(screen.getByLabelText('Courier'), { target: { value: 'DHL' } })
    fireEvent.change(screen.getByLabelText('Tracking number'), { target: { value: 'TRACK-1' } })
    fireEvent.change(screen.getByLabelText('Expected delivery date'), { target: { value: '2027-03-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Complete shipping' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Complete shipping' }))

    await vi.waitFor(() => {
      expect(api.calls.some((c) => c.path === '/shipping/ship1/complete' && c.method === 'POST')).toBe(true)
    })
    await screen.findByText('(completed)')
    expect(screen.getByText('DHL')).toBeTruthy()
  })
})
