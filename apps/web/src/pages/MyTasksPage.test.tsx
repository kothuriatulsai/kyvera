import type { ProtoRequest, ProtoWork, Task } from '@kyvera/shared-types'
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { adminSession, financeSession, merchandiserSession, pmoSession, productDesignerSession } from '../test/fixtures'
import { myCountsRefreshed } from '../lib/activityEvents'
import { route, stubApi } from '../test/mockApi'
import { renderApp } from '../test/renderApp'

const UPLOAD_TASK: Task = {
  type: 'UPLOAD_FIRST_VERSION',
  message: 'Upload v1 for TP-000002.',
  link: '/tech-packs/tp-2',
  projectId: 'pr-1',
  projectCode: 'PRJ-000001',
  techPackId: 'tp-2',
  techPackCode: 'TP-000002',
  occurredAt: '2026-10-10T00:00:00.000Z',
  overdue: false,
}

describe('GET /me/tasks', () => {
  it('is the home page, listing each task as a link to where it points', async () => {
    stubApi([route('GET', '/me/tasks', { body: [UPLOAD_TASK] })])
    renderApp('/', { session: productDesignerSession })

    expect(await screen.findByRole('heading', { name: 'My tasks' })).toBeTruthy()
    const link = screen.getByRole('link', { name: 'Upload v1 for TP-000002.' })
    expect(link.getAttribute('href')).toBe('/tech-packs/tp-2')
    expect(screen.getByText('(PRJ-000001)')).toBeTruthy()
  })

  it('says so when there are no tasks right now', async () => {
    stubApi([route('GET', '/me/tasks', { body: [] })])
    renderApp('/', { session: adminSession })

    await screen.findByText('No tasks right now.')
  })

  it('surfaces the API error message when the request fails', async () => {
    stubApi([route('GET', '/me/tasks', { status: 500, body: { error: 'Something broke' } })])
    renderApp('/', { session: adminSession })

    expect((await screen.findByRole('alert')).textContent).toBe('Something broke')
  })

  it('shows the nav badge once the background poll resolves, and it goes to "/"', async () => {
    stubApi([route('GET', '/me/tasks', { body: [UPLOAD_TASK] })])
    renderApp('/account', { session: productDesignerSession })

    const link = await screen.findByRole('link', { name: 'My tasks (1)' })
    expect(link.getAttribute('href')).toBe('/')
  })

  // U3: overdue first regardless of age, then newest first within each group.
  it('U3: sorts overdue tasks first, then newest first by occurredAt', async () => {
    const oldUpload: Task = { ...UPLOAD_TASK, message: 'Old upload task', occurredAt: '2026-01-01T00:00:00.000Z' }
    const newUpload: Task = { ...UPLOAD_TASK, message: 'New upload task', occurredAt: '2026-10-01T00:00:00.000Z' }
    const overdue: Task = {
      type: 'RECONFIRM_DELIVERY_DATE',
      message: 'Reconfirm the delivery date for PW-000001.',
      link: '/proto-work/pw1',
      projectId: 'p1',
      projectCode: 'PRJ-000001',
      protoWorkId: 'pw1',
      protoWorkCode: 'PW-000001',
      // Older than both uploads, yet must still sort first - overdue beats age.
      occurredAt: '2025-01-01T00:00:00.000Z',
      overdue: true,
    }
    stubApi([route('GET', '/me/tasks', { body: [oldUpload, overdue, newUpload] })])
    renderApp('/', { session: productDesignerSession })

    const items = await screen.findAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining('Reconfirm the delivery date for PW-000001.'),
      expect.stringContaining('New upload task'),
      expect.stringContaining('Old upload task'),
    ])
  })

  it('U3: shows an "Overdue" badge only on an overdue task', async () => {
    const overdue: Task = {
      type: 'RECONFIRM_DELIVERY_DATE',
      message: 'Reconfirm the delivery date for PW-000001.',
      link: '/proto-work/pw1',
      projectId: 'p1',
      projectCode: 'PRJ-000001',
      protoWorkId: 'pw1',
      protoWorkCode: 'PW-000001',
      occurredAt: '2026-10-10T00:00:00.000Z',
      overdue: true,
    }
    stubApi([route('GET', '/me/tasks', { body: [UPLOAD_TASK, overdue] })])
    renderApp('/', { session: productDesignerSession })

    await screen.findByText('Upload v1 for TP-000002.')
    expect(screen.getAllByText('Overdue')).toHaveLength(1)
  })

  // B3: previously this list only reloaded on navigation, so it could sit
  // showing a task the nav badge no longer agreed with.
  it('B3: reloads the list in step with a background counts refresh, without navigating away', async () => {
    let tasks: Task[] = [UPLOAD_TASK]
    stubApi([{ method: 'GET', path: '/me/tasks', respond: () => ({ body: tasks }) }])
    renderApp('/', { session: productDesignerSession })
    await screen.findByRole('link', { name: 'Upload v1 for TP-000002.' })

    tasks = []
    myCountsRefreshed.emit()

    await screen.findByText('No tasks right now.')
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

// ADR 0015: "My tasks" gained three PMO contributions plus FINANCE's and
// MERCHANDISER's first-ever tasks. Each one here actually clicks through to
// the real, now-built destination page (not just a string comparison on
// `link`), proving these routes exist and render rather than 404ing - the
// thing Slice A's tasks couldn't prove before Slice B's pages existed.
describe('Slice B tasks link to the real pages (ADR 0015)', () => {
  it('ASSIGN_MANUFACTURER (PMO) goes to the Proto Request detail page', async () => {
    const task: Task = {
      type: 'ASSIGN_MANUFACTURER',
      message: 'Assign a manufacturer for PR-000001.',
      link: '/proto-requests/pr1',
      projectId: 'p1',
      projectCode: 'PRJ-000001',
      protoRequestId: 'pr1',
      protoRequestCode: 'PR-000001',
      occurredAt: '2026-10-10T00:00:00.000Z',
      overdue: false,
    }
    stubApi([
      route('GET', '/me/tasks', { body: [task] }),
      route('GET', '/proto-requests/pr1', { body: minimalProtoRequest('pr1', 'PR-000001') }),
    ])
    renderApp('/', { session: pmoSession })

    fireEvent.click(await screen.findByRole('link', { name: task.message }))

    await screen.findByRole('heading', { name: 'PR-000001' })
  })

  it('CONFIRM_PROTO_REQUEST (PMO) goes to the Proto Request detail page', async () => {
    const task: Task = {
      type: 'CONFIRM_PROTO_REQUEST',
      message: 'Confirm PR-000001.',
      link: '/proto-requests/pr1',
      projectId: 'p1',
      projectCode: 'PRJ-000001',
      protoRequestId: 'pr1',
      protoRequestCode: 'PR-000001',
      occurredAt: '2026-10-10T00:00:00.000Z',
      overdue: false,
    }
    stubApi([
      route('GET', '/me/tasks', { body: [task] }),
      route('GET', '/proto-requests/pr1', { body: minimalProtoRequest('pr1', 'PR-000001') }),
    ])
    renderApp('/', { session: pmoSession })

    fireEvent.click(await screen.findByRole('link', { name: task.message }))

    await screen.findByRole('heading', { name: 'PR-000001' })
  })

  it("UPLOAD_PO (FINANCE's first-ever task) goes to the Proto Request detail page", async () => {
    const task: Task = {
      type: 'UPLOAD_PO',
      message: 'Upload the PO for PR-000001.',
      link: '/proto-requests/pr1',
      projectId: 'p1',
      projectCode: 'PRJ-000001',
      protoRequestId: 'pr1',
      protoRequestCode: 'PR-000001',
      occurredAt: '2026-10-10T00:00:00.000Z',
      overdue: false,
    }
    stubApi([
      route('GET', '/me/tasks', { body: [task] }),
      route('GET', '/proto-requests/pr1', { body: minimalProtoRequest('pr1', 'PR-000001') }),
    ])
    renderApp('/', { session: financeSession })

    fireEvent.click(await screen.findByRole('link', { name: task.message }))

    await screen.findByRole('heading', { name: 'PR-000001' })
  })

  it('ASSIGN_MERCHANDISER (PMO) goes to the Proto Work detail page', async () => {
    const task: Task = {
      type: 'ASSIGN_MERCHANDISER',
      message: 'Assign a merchandiser for PW-000001.',
      link: '/proto-work/pw1',
      projectId: 'p1',
      projectCode: 'PRJ-000001',
      protoWorkId: 'pw1',
      protoWorkCode: 'PW-000001',
      occurredAt: '2026-10-10T00:00:00.000Z',
      overdue: false,
    }
    stubApi([
      route('GET', '/me/tasks', { body: [task] }),
      route('GET', '/proto-work/pw1', { body: minimalProtoWork('pw1', 'PW-000001') }),
      route('GET', '/proto-requests/pr1', { body: minimalProtoRequest('pr1', 'PR-000001') }),
      // ADR 0020: ProtoWorkDetailPage's own "View QO-..." cross-link lookup.
      route('GET', /^\/quality-orders/, { body: [] }),
    ])
    renderApp('/', { session: pmoSession })

    fireEvent.click(await screen.findByRole('link', { name: task.message }))

    await screen.findByRole('heading', { name: 'PW-000001' })
  })

  it("RECONFIRM_DELIVERY_DATE (MERCHANDISER's first-ever task) goes to the Proto Work detail page", async () => {
    const task: Task = {
      type: 'RECONFIRM_DELIVERY_DATE',
      message: 'Reconfirm the delivery date for PW-000001.',
      link: '/proto-work/pw1',
      projectId: 'p1',
      projectCode: 'PRJ-000001',
      protoWorkId: 'pw1',
      protoWorkCode: 'PW-000001',
      occurredAt: '2026-10-10T00:00:00.000Z',
      overdue: true,
    }
    stubApi([
      route('GET', '/me/tasks', { body: [task] }),
      route('GET', '/proto-work/pw1', { body: minimalProtoWork('pw1', 'PW-000001') }),
      route('GET', '/proto-requests/pr1', { body: minimalProtoRequest('pr1', 'PR-000001') }),
      // ADR 0020: ProtoWorkDetailPage's own "View QO-..." cross-link lookup.
      route('GET', /^\/quality-orders/, { body: [] }),
    ])
    renderApp('/', { session: merchandiserSession })

    fireEvent.click(await screen.findByRole('link', { name: task.message }))

    await screen.findByRole('heading', { name: 'PW-000001' })
  })
})

describe('Notifications bell', () => {
  it('shows the unread count from the background poll and opens the dropdown on click', async () => {
    stubApi([
      route('GET', '/me/tasks', { body: [] }),
      route('GET', '/me/notifications/unread-count', { body: { count: 3 } }),
      route('GET', '/me/notifications', { body: { items: [], nextCursor: null } }),
    ])
    renderApp('/', { session: adminSession })

    const bell = await screen.findByRole('button', { name: 'Notifications (3)' })
    fireEvent.click(bell)

    await screen.findByText('No notifications yet.')
  })

  // U2: a floating panel, not a block pushed into normal page flow.
  it('U2: moves focus into the panel on open, and closes on click-outside, returning focus to the bell', async () => {
    stubApi([
      route('GET', '/me/tasks', { body: [] }),
      route('GET', '/me/notifications/unread-count', { body: { count: 0 } }),
      route('GET', '/me/notifications', { body: { items: [], nextCursor: null } }),
    ])
    renderApp('/', { session: adminSession })

    const bell = await screen.findByRole('button', { name: 'Notifications' })
    fireEvent.click(bell)
    const panel = await screen.findByRole('region', { name: 'Notifications' })
    expect(document.activeElement).toBe(panel)

    fireEvent.mouseDown(document.body)

    expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull()
    expect(document.activeElement).toBe(bell)
  })

  it('U2: closes on Escape, returning focus to the bell', async () => {
    stubApi([
      route('GET', '/me/tasks', { body: [] }),
      route('GET', '/me/notifications/unread-count', { body: { count: 0 } }),
      route('GET', '/me/notifications', { body: { items: [], nextCursor: null } }),
    ])
    renderApp('/', { session: adminSession })

    const bell = await screen.findByRole('button', { name: 'Notifications' })
    fireEvent.click(bell)
    await screen.findByRole('region', { name: 'Notifications' })

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull()
    expect(document.activeElement).toBe(bell)
  })

  // U2: "Mark all as read" is new to the panel itself (previously only on
  // the full /notifications page).
  it('U2: "Mark all as read" in the panel clears every unread notification', async () => {
    let items = [
      {
        id: 'n-1',
        type: 'TECH_PACK_VERSION_UPLOADED' as const,
        message: 'TP-000002 v1 is ready for review.',
        link: '/tech-packs/tp-2',
        createdAt: '2026-10-10T00:00:00.000Z',
        readAt: null as string | null,
      },
    ]
    stubApi([
      route('GET', '/me/tasks', { body: [] }),
      route('GET', '/me/notifications/unread-count', { body: { count: 1 } }),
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
    renderApp('/', { session: adminSession })

    fireEvent.click(await screen.findByRole('button', { name: 'Notifications (1)' }))
    const markAllRead = await screen.findByRole('button', { name: 'Mark all as read' })
    expect(markAllRead.hasAttribute('disabled')).toBe(false)

    fireEvent.click(markAllRead)

    await vi.waitFor(() => {
      expect(screen.getByText('TP-000002 v1 is ready for review.').closest('li')?.className).toBe('read')
    })
  })

  // The dropdown's own click-to-navigate is a separate code path from the
  // full /notifications page's (NotificationBell doesn't share
  // NotificationsPage's handler) - this proves it independently, for one of
  // Slice B's new notification types.
  it('navigates to a Slice B notification\'s real destination from the dropdown', async () => {
    stubApi([
      route('GET', '/me/tasks', { body: [] }),
      route('GET', '/me/notifications/unread-count', { body: { count: 1 } }),
      route('GET', '/me/notifications', {
        body: {
          items: [
            {
              id: 'n-ma',
              type: 'MANUFACTURER_ASSIGNED',
              message: 'PR-000001: manufacturer assigned - PO needed.',
              link: '/proto-requests/pr1',
              createdAt: '2026-11-10T00:00:00.000Z',
              readAt: null,
            },
          ],
          nextCursor: null,
        },
      }),
      route('POST', '/me/notifications/n-ma/read', { status: 204 }),
      route('GET', '/proto-requests/pr1', { body: minimalProtoRequest('pr1', 'PR-000001') }),
    ])
    renderApp('/', { session: adminSession })

    fireEvent.click(await screen.findByRole('button', { name: 'Notifications (1)' }))
    fireEvent.click(await screen.findByText('PR-000001: manufacturer assigned - PO needed.'))

    await screen.findByRole('heading', { name: 'PR-000001' })
  })

  // B2: the bell's own unread count comes from `useBackgroundCounts`, not
  // anything local to the dropdown - this proves marking a notification
  // read reaches it immediately (via client.ts's myActivityChanged signal),
  // not just on the next 60s poll tick.
  it('B2: marking a notification read from the dropdown drops the bell count immediately', async () => {
    let unread = 1
    stubApi([
      route('GET', '/me/tasks', { body: [] }),
      { method: 'GET', path: '/me/notifications/unread-count', respond: () => ({ body: { count: unread } }) },
      route('GET', '/me/notifications', {
        body: {
          items: [
            {
              id: 'n-1',
              type: 'TECH_PACK_VERSION_UPLOADED',
              message: 'TP-000002 v1 is ready for review.',
              link: '/tech-packs/tp-2',
              createdAt: '2026-10-10T00:00:00.000Z',
              readAt: null,
            },
          ],
          nextCursor: null,
        },
      }),
      {
        method: 'POST',
        path: '/me/notifications/n-1/read',
        respond: () => {
          unread = 0
          return { status: 204 }
        },
      },
      route('GET', '/tech-packs/tp-2', { status: 404, body: { error: 'Not found' } }),
    ])
    renderApp('/', { session: adminSession })

    fireEvent.click(await screen.findByRole('button', { name: 'Notifications (1)' }))
    fireEvent.click(await screen.findByText('TP-000002 v1 is ready for review.'))

    await screen.findByRole('button', { name: /^Notifications$/ })
  })
})
