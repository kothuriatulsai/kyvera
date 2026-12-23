import type { Notification, ProtoRequest, ProtoWork } from '@kyvera/shared-types'
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { adminSession } from '../test/fixtures'
import { myCountsRefreshed } from '../lib/activityEvents'
import { route, stubApi } from '../test/mockApi'
import { renderApp } from '../test/renderApp'

const UNREAD: Notification = {
  id: 'n-1',
  type: 'TECH_PACK_VERSION_UPLOADED',
  message: 'TP-000002 v1 is ready for review.',
  link: '/tech-packs/tp-2',
  createdAt: '2026-10-10T00:00:00.000Z',
  readAt: null,
}

const READ: Notification = {
  id: 'n-2',
  type: 'PROJECT_MEMBER_ADDED',
  message: 'You were added to project PRJ-000001.',
  link: '/projects/pr-1',
  createdAt: '2026-10-09T00:00:00.000Z',
  readAt: '2026-10-09T01:00:00.000Z',
}

describe('GET /me/notifications', () => {
  it('lists notifications and says so when there are none', async () => {
    stubApi([route('GET', '/me/notifications', { body: { items: [], nextCursor: null } })])
    renderApp('/notifications', { session: adminSession })

    await screen.findByText('No notifications yet.')
  })

  it('renders each notification and marks one read on click, then navigates to its link', async () => {
    const api = stubApi([
      route('GET', '/me/notifications', { body: { items: [UNREAD, READ], nextCursor: null } }),
      route('POST', '/me/notifications/n-1/read', { status: 204 }),
      route('GET', '/tech-packs/tp-2', { status: 404, body: { error: 'Not found' } }),
    ])
    renderApp('/notifications', { session: adminSession })

    const row = await screen.findByText('TP-000002 v1 is ready for review.')
    fireEvent.click(row)

    await screen.findByText('Not found')
    expect(api.calls.find((c) => c.path === '/me/notifications/n-1/read')?.method).toBe('POST')
  })

  it('does not call mark-read again for one already read', async () => {
    const api = stubApi([
      route('GET', '/me/notifications', { body: { items: [READ], nextCursor: null } }),
      route('GET', '/projects/pr-1', { status: 404, body: { error: 'Not found' } }),
    ])
    renderApp('/notifications', { session: adminSession })

    fireEvent.click(await screen.findByText('You were added to project PRJ-000001.'))

    await screen.findByText('Not found')
    expect(api.calls.some((c) => c.path.includes('/read'))).toBe(false)
  })

  it('"Mark all as read" clears every unread notification', async () => {
    // Stateful GET: B2/B3 (notifyMyActivityChanged) makes this mutation
    // also trigger a background reload of this same page, racing the
    // optimistic local update below - a static mock would win that race
    // with stale "still unread" data and undo it.
    let items = [UNREAD]
    const api = stubApi([
      { method: 'GET', path: '/me/notifications', respond: () => ({ body: { items, nextCursor: null } }) },
      {
        method: 'POST',
        path: '/me/notifications/read-all',
        respond: () => {
          items = items.map((n) => ({ ...n, readAt: n.readAt ?? '2026-10-10T01:00:00.000Z' }))
          return { status: 204 }
        },
      },
    ])
    renderApp('/notifications', { session: adminSession })
    await screen.findByText('TP-000002 v1 is ready for review.')

    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }))

    await vi.waitFor(() => {
      expect(
        (screen.getByRole('button', { name: 'Mark all as read' }) as HTMLButtonElement).disabled,
      ).toBe(true)
    })
    expect(api.calls.some((c) => c.path === '/me/notifications/read-all' && c.method === 'POST')).toBe(
      true,
    )
  })

  it('shows a "Load more" button only while there is a next page', async () => {
    // mockApi matches on pathname only (query strings are stripped), so
    // telling the first and second page apart needs a stateful responder,
    // not two routes for the same path - same pattern other tests here use
    // to simulate "succeeds on retry".
    let calls = 0
    stubApi([
      {
        method: 'GET',
        path: '/me/notifications',
        respond: () => {
          calls += 1
          return calls === 1
            ? { body: { items: [UNREAD], nextCursor: 'n-1' } }
            : { body: { items: [READ], nextCursor: null } }
        },
      },
    ])
    renderApp('/notifications', { session: adminSession })
    await screen.findByText('TP-000002 v1 is ready for review.')

    const loadMore = screen.getByRole('button', { name: 'Load more' })
    fireEvent.click(loadMore)

    await screen.findByText('You were added to project PRJ-000001.')
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('surfaces the API error message when the request fails', async () => {
    stubApi([route('GET', '/me/notifications', { status: 500, body: { error: 'Something broke' } })])
    renderApp('/notifications', { session: adminSession })

    expect((await screen.findByRole('alert')).textContent).toBe('Something broke')
  })

  // B3: previously this page only reloaded on navigation, so it could sit
  // showing a notification the nav badge no longer agreed with. The reload
  // merges the refetched first page in rather than replacing the list
  // wholesale, so it doesn't collapse an already-loaded second page (from
  // "Load more") back down to page 1.
  it('B3: a background counts refresh merges in without collapsing an already-loaded second page', async () => {
    let page1Items: Notification[] = [UNREAD]
    stubApi([
      {
        method: 'GET',
        path: '/me/notifications',
        respond: (req) =>
          req.query.includes('n-1')
            ? { body: { items: [READ], nextCursor: null } }
            : { body: { items: page1Items, nextCursor: 'n-1' } },
      },
    ])
    renderApp('/notifications', { session: adminSession })
    await screen.findByText('TP-000002 v1 is ready for review.')

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByText('You were added to project PRJ-000001.')

    // Something changed on page 1 (e.g. this notification was just read
    // elsewhere) - the quiet merge updates it in place...
    page1Items = [{ ...UNREAD, readAt: '2026-10-10T02:00:00.000Z' }]
    myCountsRefreshed.emit()

    // ...without discarding the second page already pulled in.
    await vi.waitFor(() => {
      expect(screen.getByText('TP-000002 v1 is ready for review.').closest('li')?.className).toBe('read')
    })
    expect(screen.getByText('You were added to project PRJ-000001.')).toBeTruthy()
  })
})

function minimalProtoRequest(id: string, code: string): ProtoRequest {
  return {
    id,
    code,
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
    manufacturerId: null,
    manufacturer: null,
    manufacturerAssignedAt: null,
    manufacturerAssignedById: null,
    manufacturerAssignedBy: null,
    commercialNotes: null,
    poAttachment: null,
    agreedDeliveryDate: null,
    confirmationNote: null,
    confirmedAt: null,
    confirmedById: null,
    confirmedBy: null,
    protoWork: null,
    createdAt: '2026-09-10T00:00:00.000Z',
  }
}

function minimalProtoWork(id: string, code: string): ProtoWork {
  return {
    id,
    code,
    projectId: 'p1',
    project: { id: 'p1', code: 'PRJ-000001', name: 'Solar Lantern Proto' },
    protoRequestId: 'pr1',
    protoRequest: { id: 'pr1', code: 'PR-000001' },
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
  }
}

// ADR 0015's five new notification types all link into pages Slice A didn't
// have yet - each of these actually clicks through and renders the real
// destination, not just comparing the `link` string.
describe('Slice B notification types link to the real pages (ADR 0015)', () => {
  it('MANUFACTURER_ASSIGNED goes to the Proto Request detail page', async () => {
    const notification: Notification = {
      id: 'n-ma',
      type: 'MANUFACTURER_ASSIGNED',
      message: 'PR-000001: manufacturer assigned - PO needed.',
      link: '/proto-requests/pr1',
      createdAt: '2026-11-10T00:00:00.000Z',
      readAt: null,
    }
    stubApi([
      route('GET', '/me/notifications', { body: { items: [notification], nextCursor: null } }),
      route('POST', '/me/notifications/n-ma/read', { status: 204 }),
      route('GET', '/proto-requests/pr1', { body: minimalProtoRequest('pr1', 'PR-000001') }),
    ])
    renderApp('/notifications', { session: adminSession })

    fireEvent.click(await screen.findByText(notification.message))

    await screen.findByRole('heading', { name: 'PR-000001' })
  })

  it('PROTO_REQUEST_PO_UPLOADED goes to the Proto Request detail page', async () => {
    const notification: Notification = {
      id: 'n-po',
      type: 'PROTO_REQUEST_PO_UPLOADED',
      message: 'PR-000001: PO uploaded - ready to confirm.',
      link: '/proto-requests/pr1',
      createdAt: '2026-11-10T00:00:00.000Z',
      readAt: null,
    }
    stubApi([
      route('GET', '/me/notifications', { body: { items: [notification], nextCursor: null } }),
      route('POST', '/me/notifications/n-po/read', { status: 204 }),
      route('GET', '/proto-requests/pr1', { body: minimalProtoRequest('pr1', 'PR-000001') }),
    ])
    renderApp('/notifications', { session: adminSession })

    fireEvent.click(await screen.findByText(notification.message))

    await screen.findByRole('heading', { name: 'PR-000001' })
  })

  it('PROTO_WORK_QUEUED goes to the Proto Work detail page', async () => {
    const notification: Notification = {
      id: 'n-q',
      type: 'PROTO_WORK_QUEUED',
      message: 'PW-000001 released to the work queue.',
      link: '/proto-work/pw1',
      createdAt: '2026-11-10T00:00:00.000Z',
      readAt: null,
    }
    stubApi([
      route('GET', '/me/notifications', { body: { items: [notification], nextCursor: null } }),
      route('POST', '/me/notifications/n-q/read', { status: 204 }),
      route('GET', '/proto-work/pw1', { body: minimalProtoWork('pw1', 'PW-000001') }),
      route('GET', '/proto-requests/pr1', { body: minimalProtoRequest('pr1', 'PR-000001') }),
      // ADR 0020: ProtoWorkDetailPage's own "View QO-..." cross-link lookup.
      route('GET', /^\/quality-orders/, { body: [] }),
    ])
    renderApp('/notifications', { session: adminSession })

    fireEvent.click(await screen.findByText(notification.message))

    await screen.findByRole('heading', { name: 'PW-000001' })
  })

  it('PROTO_WORK_ASSIGNED goes to the Proto Work detail page', async () => {
    const notification: Notification = {
      id: 'n-a',
      type: 'PROTO_WORK_ASSIGNED',
      message: 'You were assigned PW-000001.',
      link: '/proto-work/pw1',
      createdAt: '2026-11-10T00:00:00.000Z',
      readAt: null,
    }
    stubApi([
      route('GET', '/me/notifications', { body: { items: [notification], nextCursor: null } }),
      route('POST', '/me/notifications/n-a/read', { status: 204 }),
      route('GET', '/proto-work/pw1', { body: minimalProtoWork('pw1', 'PW-000001') }),
      route('GET', '/proto-requests/pr1', { body: minimalProtoRequest('pr1', 'PR-000001') }),
      // ADR 0020: ProtoWorkDetailPage's own "View QO-..." cross-link lookup.
      route('GET', /^\/quality-orders/, { body: [] }),
    ])
    renderApp('/notifications', { session: adminSession })

    fireEvent.click(await screen.findByText(notification.message))

    await screen.findByRole('heading', { name: 'PW-000001' })
  })

  it('PROTO_WORK_COMPLETED goes to the Proto Work detail page', async () => {
    const notification: Notification = {
      id: 'n-c',
      type: 'PROTO_WORK_COMPLETED',
      message: 'PW-000001 marked complete.',
      link: '/proto-work/pw1',
      createdAt: '2026-11-10T00:00:00.000Z',
      readAt: null,
    }
    stubApi([
      route('GET', '/me/notifications', { body: { items: [notification], nextCursor: null } }),
      route('POST', '/me/notifications/n-c/read', { status: 204 }),
      route('GET', '/proto-work/pw1', { body: minimalProtoWork('pw1', 'PW-000001') }),
      route('GET', '/proto-requests/pr1', { body: minimalProtoRequest('pr1', 'PR-000001') }),
      // ADR 0020: ProtoWorkDetailPage's own "View QO-..." cross-link lookup.
      route('GET', /^\/quality-orders/, { body: [] }),
    ])
    renderApp('/notifications', { session: adminSession })

    fireEvent.click(await screen.findByText(notification.message))

    await screen.findByRole('heading', { name: 'PW-000001' })
  })
})
