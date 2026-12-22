import type { QualityOrder } from '@kyvera/shared-types'
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { merchandiserSession, merchandiserUser, pmoSession, pmoUser } from '../test/fixtures'
import { route, stubApi } from '../test/mockApi'
import { renderApp } from '../test/renderApp'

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

describe('Quality Order list - tabs', () => {
  it('shows the Awaiting QA tab by default', async () => {
    stubApi([route('GET', '/quality-orders', { body: [qualityOrder()] })])
    renderApp('/quality-orders', { session: pmoSession })

    await screen.findByRole('link', { name: 'QO-000001' })
    expect(screen.getByRole('tab', { name: 'Awaiting QA' }).getAttribute('aria-selected')).toBe('true')
  })

  it('switches tabs by status, client-side', async () => {
    stubApi([
      route('GET', '/quality-orders', {
        body: [qualityOrder({ id: 'qo1', code: 'QO-000001', status: 'AWAITING_QA' }), qualityOrder({ id: 'qo2', code: 'QO-000002', status: 'APPROVED' })],
      }),
    ])
    renderApp('/quality-orders', { session: pmoSession })

    await screen.findByRole('link', { name: 'QO-000001' })
    expect(screen.queryByRole('link', { name: 'QO-000002' })).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: 'Approved' }))

    await screen.findByRole('link', { name: 'QO-000002' })
    expect(screen.queryByRole('link', { name: 'QO-000001' })).toBeNull()
  })

  it('says so when a tab is empty', async () => {
    stubApi([route('GET', '/quality-orders', { body: [] })])
    renderApp('/quality-orders', { session: pmoSession })

    await screen.findByText('Nothing waiting. A Quality Order appears here once a Proto Work completes.')
  })
})

describe('Quality Order list - Mine filter', () => {
  it('is shown only to MERCHANDISER', async () => {
    stubApi([route('GET', '/quality-orders', { body: [] })])
    renderApp('/quality-orders', { session: pmoSession })

    await screen.findByText(/Nothing waiting/)
    expect(screen.queryByLabelText('Mine')).toBeNull()
  })

  it('filters to the Merchandiser’s own assignment', async () => {
    const other = qualityOrder({
      id: 'qo-other',
      code: 'QO-000002',
      assignedMerchandiserId: pmoUser.id,
      assignedMerchandiser: pmoUser,
    })
    stubApi([route('GET', '/quality-orders', { body: [qualityOrder(), other] })])
    renderApp('/quality-orders', { session: merchandiserSession })

    await screen.findByRole('link', { name: 'QO-000001' })
    expect(screen.getByRole('link', { name: 'QO-000002' })).toBeTruthy()

    fireEvent.click(screen.getByLabelText('Mine'))

    expect(screen.getByRole('link', { name: 'QO-000001' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'QO-000002' })).toBeNull()
  })

  it('distinguishes "nothing is yours" from "this tab is empty"', async () => {
    const other = qualityOrder({ id: 'qo-other', code: 'QO-000002', assignedMerchandiserId: pmoUser.id, assignedMerchandiser: pmoUser })
    stubApi([route('GET', '/quality-orders', { body: [other] })])
    renderApp('/quality-orders', { session: merchandiserSession })

    await screen.findByRole('link', { name: 'QO-000002' })
    fireEvent.click(screen.getByLabelText('Mine'))

    await screen.findByText('Nothing here is yours yet, though other Quality Orders are waiting on QA.')
  })
})
