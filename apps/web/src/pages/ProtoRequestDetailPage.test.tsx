import type { Attachment, ManufacturerMaster, ProtoRequest, UserRole } from '@kyvera/shared-types'
import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  ALL_SESSIONS,
  adminSession,
  engineeringSession,
  financeSession,
  financeUser,
  managementSession,
  managementUser,
  merchandiserSession,
  pmoSession,
  pmoUser,
  productDesignerSession,
  productDesignerUser,
} from '../test/fixtures'
import { route, stubApi } from '../test/mockApi'
import { renderApp } from '../test/renderApp'

const DETAIL = '/proto-requests/proto1'

/**
 * `versionOverrides` merges into the pinned version (as before); `topOverrides`
 * merges into the Proto Request itself - needed for Stage 4's own fields
 * (manufacturer/poAttachment/confirmedAt/protoWork), which live at the top level.
 */
function protoRequest(
  versionOverrides: Partial<ProtoRequest['techPackVersion']> = {},
  topOverrides: Partial<ProtoRequest> = {},
): ProtoRequest {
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
      approval: {
        id: 'ap1',
        techPackVersionId: 'v1',
        decision: 'APPROVED',
        decidedById: managementUser.id,
        decidedBy: managementUser,
        decidedAt: '2026-09-11T00:00:00.000Z',
        notes: null,
      },
      ...versionOverrides,
    },
    // Stage 4 (ADR 0015) - unset by default; `topOverrides` sets whichever
    // of these a given test needs.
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
    ...topOverrides,
  }
}

const ACTIVE_MANUFACTURER: ManufacturerMaster = {
  id: 'm1',
  name: 'Acme Fabrication',
  contactName: 'Alice Acme',
  contactEmail: 'alice@acme.test',
  contactPhone: null,
  isActive: true,
  createdById: pmoUser.id,
  createdAt: '2026-09-01T00:00:00.000Z',
  canDelete: false,
}

function poAttachment(overrides: Partial<Attachment> = {}): Attachment {
  return {
    id: 'po1',
    storageKey: 'sk-po1',
    originalName: 'po.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    uploadedById: financeUser.id,
    uploadedBy: financeUser,
    uploadedAt: '2026-09-12T00:00:00.000Z',
    techPackVersionId: null,
    ...overrides,
  }
}

const byRole = Object.fromEntries(ALL_SESSIONS.map((s) => [s.user.role, s])) as Record<
  UserRole,
  (typeof ALL_SESSIONS)[number]
>

function fileOf(name: string, sizeBytes: number, type = 'application/pdf'): File {
  return new File([new Uint8Array(sizeBytes)], name, { type })
}

describe('Proto Request detail', () => {
  it('shows the code, links to the project and tech pack, the pinned version, and who approved it', async () => {
    stubApi([route('GET', DETAIL, { body: protoRequest() })])
    renderApp(DETAIL, { session: adminSession })

    await screen.findByRole('heading', { name: 'PR-000001' })
    expect(screen.getByRole('link', { name: 'Solar Lantern Proto' }).getAttribute('href')).toBe('/projects/p1')
    expect(screen.getByRole('link', { name: 'TP-000001' }).getAttribute('href')).toBe('/tech-packs/tp1')
    expect(screen.getByText('v1')).toBeTruthy()
    expect(screen.getByText(`${managementUser.name} · Sep 11, 2026`)).toBeTruthy()
  })

  it('lists the approved version files as download buttons', async () => {
    const withFile = protoRequest({
      attachments: [
        {
          id: 'a1',
          storageKey: 'sk1',
          originalName: 'spec.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1024,
          uploadedById: productDesignerUser.id,
          uploadedBy: productDesignerUser,
          uploadedAt: '2026-09-02T00:00:00.000Z',
          techPackVersionId: 'v1',
        },
      ],
    })
    stubApi([route('GET', DETAIL, { body: withFile })])
    renderApp(DETAIL, { session: adminSession })

    const button = await screen.findByRole('button', { name: 'spec.pdf' })
    expect(screen.queryByRole('link', { name: 'spec.pdf' })).toBeNull()
    void button
  })

  it('says so when the version has no files', async () => {
    stubApi([route('GET', DETAIL, { body: protoRequest() })])
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText('No files on this version.')
  })

  it('links back to the list', async () => {
    stubApi([route('GET', DETAIL, { body: protoRequest() })])
    renderApp(DETAIL, { session: adminSession })

    const back = await screen.findByRole('link', { name: /All proto requests/ })
    expect(back.getAttribute('href')).toBe('/proto-requests')
  })

  it('surfaces the API error message when the proto request is not found', async () => {
    stubApi([route('GET', DETAIL, { status: 404, body: { error: 'Proto Request not found' } })])
    renderApp(DETAIL, { session: adminSession })

    expect((await screen.findByRole('alert')).textContent).toBe('Proto Request not found')
  })
})

describe('Stage 4 status', () => {
  it('shows "not yet" for manufacturer, PO and confirmation before any Stage 4 step has happened', async () => {
    stubApi([route('GET', DETAIL, { body: protoRequest() })])
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText('Not yet assigned.')
    await screen.findByText('Not yet uploaded.')
    await screen.findByText('Not yet confirmed.')
  })

  it('shows the assigned manufacturer with who and when', async () => {
    const withManufacturer = protoRequest({}, {
      manufacturerId: ACTIVE_MANUFACTURER.id,
      manufacturer: ACTIVE_MANUFACTURER,
      manufacturerAssignedAt: '2026-09-12T00:00:00.000Z',
      manufacturerAssignedById: pmoUser.id,
      manufacturerAssignedBy: pmoUser,
      commercialNotes: 'Agreed 500 units at $4 each',
    })
    stubApi([route('GET', DETAIL, { body: withManufacturer })])
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText('Acme Fabrication')
    await screen.findByText(`Assigned by ${pmoUser.name} · Sep 12, 2026`)
    await screen.findByText('Agreed 500 units at $4 each')
    expect(screen.queryByText('Inactive')).toBeNull()
  })

  it('marks a since-deactivated manufacturer Inactive, but still shows it', async () => {
    const deactivated = { ...ACTIVE_MANUFACTURER, isActive: false }
    const withManufacturer = protoRequest({}, { manufacturerId: deactivated.id, manufacturer: deactivated })
    stubApi([route('GET', DETAIL, { body: withManufacturer })])
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText('Acme Fabrication')
    await screen.findByText('Inactive')
  })

  it('shows the uploaded PO as a download button with who and when', async () => {
    const withPo = protoRequest({}, { manufacturerId: 'm1', manufacturer: ACTIVE_MANUFACTURER, poAttachment: poAttachment() })
    stubApi([route('GET', DETAIL, { body: withPo })])
    renderApp(DETAIL, { session: adminSession })

    await screen.findByRole('button', { name: 'po.pdf' })
    await screen.findByText(`Uploaded by ${financeUser.name} · Sep 12, 2026`)
  })

  it('shows confirmation details and a link to the new Proto Work', async () => {
    const confirmed = protoRequest(
      {},
      {
        manufacturerId: 'm1',
        manufacturer: ACTIVE_MANUFACTURER,
        poAttachment: poAttachment(),
        agreedDeliveryDate: '2027-01-15T00:00:00.000Z',
        confirmationNote: 'Rush order',
        confirmedAt: '2026-09-13T00:00:00.000Z',
        confirmedById: pmoUser.id,
        confirmedBy: pmoUser,
        protoWork: { id: 'pw1', code: 'PW-000001', status: 'QUEUED' },
      },
    )
    stubApi([route('GET', DETAIL, { body: confirmed })])
    renderApp(DETAIL, { session: adminSession })

    await screen.findByText(`Confirmed by ${pmoUser.name} · Sep 13, 2026`)
    await screen.findByText(/Jan 15, 2027/)
    await screen.findByText('Rush order')
    const link = await screen.findByRole('link', { name: 'View PW-000001' })
    expect(link.getAttribute('href')).toBe('/proto-work/pw1')
  })
})

describe('Assign manufacturer control', () => {
  it.each(['PMO', 'ADMIN'] as UserRole[])('is shown to %s before confirmation', async (role) => {
    stubApi([
      route('GET', DETAIL, { body: protoRequest() }),
      route('GET', '/manufacturers', { body: [ACTIVE_MANUFACTURER] }),
    ])
    renderApp(DETAIL, { session: byRole[role] })

    await screen.findByRole('heading', { name: 'Assign manufacturer' })
  })

  it.each(ALL_SESSIONS.filter((s) => s.user.role !== 'PMO' && s.user.role !== 'ADMIN'))(
    'is not shown to $user.role',
    async (session) => {
      stubApi([route('GET', DETAIL, { body: protoRequest() })])
      renderApp(DETAIL, { session })

      await screen.findByText('Not yet assigned.')
      expect(screen.queryByRole('heading', { name: 'Assign manufacturer' })).toBeNull()
    },
  )

  it('is hidden once confirmed, even for PMO/ADMIN', async () => {
    const confirmed = protoRequest(
      {},
      {
        manufacturerId: 'm1',
        manufacturer: ACTIVE_MANUFACTURER,
        poAttachment: poAttachment(),
        confirmedAt: '2026-09-13T00:00:00.000Z',
        confirmedById: pmoUser.id,
        confirmedBy: pmoUser,
      },
    )
    stubApi([route('GET', DETAIL, { body: confirmed })])
    renderApp(DETAIL, { session: pmoSession })

    await screen.findByText(`Confirmed by ${pmoUser.name} · Sep 13, 2026`)
    expect(screen.queryByRole('heading', { name: /manufacturer$/ })).toBeNull()
  })

  it('only lists active manufacturers - the picker calls GET /manufacturers with no includeInactive flag', async () => {
    const api = stubApi([
      route('GET', DETAIL, { body: protoRequest() }),
      route('GET', '/manufacturers', { body: [ACTIVE_MANUFACTURER] }),
    ])
    renderApp(DETAIL, { session: pmoSession })

    await screen.findByRole('heading', { name: 'Assign manufacturer' })
    const urls = api.fetchMock.mock.calls.map((call) => String(call[0]))
    expect(urls.some((url) => url.includes('/manufacturers') && !url.includes('includeInactive'))).toBe(true)
  })

  it('assigns, sending commercialNotes only when provided, and reloads', async () => {
    let current = protoRequest()
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      route('GET', '/manufacturers', { body: [ACTIVE_MANUFACTURER] }),
      {
        method: 'POST',
        path: '/proto-requests/proto1/manufacturer',
        respond: () => {
          current = protoRequest(
            {},
            { manufacturerId: ACTIVE_MANUFACTURER.id, manufacturer: ACTIVE_MANUFACTURER, manufacturerAssignedBy: pmoUser },
          )
          return { status: 201, body: current }
        },
      },
    ])
    renderApp(DETAIL, { session: pmoSession })
    await screen.findByRole('heading', { name: 'Assign manufacturer' })

    fireEvent.change(screen.getByLabelText('Manufacturer'), { target: { value: ACTIVE_MANUFACTURER.id } })
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }))
    const dialog = await screen.findByRole('dialog')
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false) // still waiting on the confirm
    fireEvent.click(within(dialog).getByRole('button', { name: 'Assign' }))

    await vi.waitFor(() => {
      const call = api.calls.find((c) => c.path === '/proto-requests/proto1/manufacturer' && c.method === 'POST')
      expect(call?.body).toEqual({ manufacturerId: ACTIVE_MANUFACTURER.id })
    })
    await screen.findByRole('heading', { name: 'Reassign manufacturer' })
  })

  it('surfaces a 400 from the API (e.g. a deactivated manufacturer) without crashing', async () => {
    stubApi([
      route('GET', DETAIL, { body: protoRequest() }),
      route('GET', '/manufacturers', { body: [ACTIVE_MANUFACTURER] }),
      route('POST', '/proto-requests/proto1/manufacturer', {
        status: 400,
        body: { error: 'Manufacturer Acme Fabrication is deactivated' },
      }),
    ])
    renderApp(DETAIL, { session: pmoSession })
    await screen.findByRole('heading', { name: 'Assign manufacturer' })

    fireEvent.change(screen.getByLabelText('Manufacturer'), { target: { value: ACTIVE_MANUFACTURER.id } })
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Assign' }))

    expect((await screen.findByRole('alert')).textContent).toBe('Manufacturer Acme Fabrication is deactivated')
  })
})

describe('Upload PO control', () => {
  const withManufacturer = protoRequest({}, { manufacturerId: 'm1', manufacturer: ACTIVE_MANUFACTURER })

  it.each(['FINANCE', 'ADMIN'] as UserRole[])('is shown to %s once a manufacturer is assigned', async (role) => {
    stubApi([route('GET', DETAIL, { body: withManufacturer })])
    renderApp(DETAIL, { session: byRole[role] })

    await screen.findByRole('heading', { name: 'Upload PO' })
  })

  it('is hidden before a manufacturer is assigned', async () => {
    stubApi([route('GET', DETAIL, { body: protoRequest() })])
    renderApp(DETAIL, { session: financeSession })

    await screen.findByText('Not yet assigned.')
    expect(screen.queryByRole('heading', { name: 'Upload PO' })).toBeNull()
  })

  it('is hidden once a PO already exists', async () => {
    const withPo = protoRequest({}, { manufacturerId: 'm1', manufacturer: ACTIVE_MANUFACTURER, poAttachment: poAttachment() })
    stubApi([route('GET', DETAIL, { body: withPo })])
    renderApp(DETAIL, { session: financeSession })

    await screen.findByRole('button', { name: 'po.pdf' })
    expect(screen.queryByRole('heading', { name: 'Upload PO' })).toBeNull()
  })

  it.each(ALL_SESSIONS.filter((s) => s.user.role !== 'FINANCE' && s.user.role !== 'ADMIN'))(
    'is not shown to $user.role',
    async (session) => {
      stubApi([route('GET', DETAIL, { body: withManufacturer })])
      renderApp(DETAIL, { session })

      await screen.findByText('Acme Fabrication')
      expect(screen.queryByRole('heading', { name: 'Upload PO' })).toBeNull()
    },
  )

  it('uploads and reloads on success', async () => {
    let current = withManufacturer
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      {
        method: 'POST',
        path: '/proto-requests/proto1/po',
        respond: () => {
          current = protoRequest(
            {},
            { manufacturerId: 'm1', manufacturer: ACTIVE_MANUFACTURER, poAttachment: poAttachment() },
          )
          return { status: 201, body: current }
        },
      },
    ])
    renderApp(DETAIL, { session: financeSession })
    await screen.findByRole('heading', { name: 'Upload PO' })

    fireEvent.change(screen.getByLabelText('File'), { target: { files: [fileOf('po.pdf', 2048)] } })
    fireEvent.click(screen.getByRole('button', { name: 'Upload PO' }))

    await vi.waitFor(() => {
      expect(api.calls.some((c) => c.path === '/proto-requests/proto1/po' && c.method === 'POST')).toBe(true)
    })
    await screen.findByRole('button', { name: 'po.pdf' })
  })
})

describe('Confirm control', () => {
  const readyToConfirm = protoRequest(
    {},
    { manufacturerId: 'm1', manufacturer: ACTIVE_MANUFACTURER, poAttachment: poAttachment() },
  )

  it.each(['PMO', 'ADMIN'] as UserRole[])('is shown to %s once a manufacturer and PO are both set', async (role) => {
    stubApi([route('GET', DETAIL, { body: readyToConfirm })])
    renderApp(DETAIL, { session: byRole[role] })

    await screen.findByRole('heading', { name: 'Confirm' })
  })

  it('is hidden until both a manufacturer and a PO are set', async () => {
    stubApi([route('GET', DETAIL, { body: protoRequest({}, { manufacturerId: 'm1', manufacturer: ACTIVE_MANUFACTURER }) })])
    renderApp(DETAIL, { session: pmoSession })

    await screen.findByText('Acme Fabrication')
    expect(screen.queryByRole('heading', { name: 'Confirm' })).toBeNull()
  })

  it.each(ALL_SESSIONS.filter((s) => s.user.role !== 'PMO' && s.user.role !== 'ADMIN'))(
    'is not shown to $user.role',
    async (session) => {
      stubApi([route('GET', DETAIL, { body: readyToConfirm })])
      renderApp(DETAIL, { session })

      await screen.findByRole('button', { name: 'po.pdf' })
      expect(screen.queryByRole('heading', { name: 'Confirm' })).toBeNull()
    },
  )

  it('confirms and the reloaded page shows the resulting Proto Work link', async () => {
    let current = readyToConfirm
    const api = stubApi([
      { method: 'GET', path: DETAIL, respond: () => ({ body: current }) },
      route('GET', '/manufacturers', { body: [ACTIVE_MANUFACTURER] }),
      {
        method: 'POST',
        path: '/proto-requests/proto1/confirm',
        respond: (request) => {
          const body = request.body as { agreedDeliveryDate: string; confirmationNote?: string }
          current = protoRequest(
            {},
            {
              manufacturerId: 'm1',
              manufacturer: ACTIVE_MANUFACTURER,
              poAttachment: poAttachment(),
              agreedDeliveryDate: body.agreedDeliveryDate,
              confirmationNote: body.confirmationNote ?? null,
              confirmedAt: '2026-09-13T00:00:00.000Z',
              confirmedById: pmoUser.id,
              confirmedBy: pmoUser,
              protoWork: { id: 'pw1', code: 'PW-000001', status: 'QUEUED' },
            },
          )
          return { status: 201, body: current }
        },
      },
    ])
    renderApp(DETAIL, { session: pmoSession })
    await screen.findByRole('heading', { name: 'Confirm' })

    fireEvent.change(screen.getByLabelText('Agreed delivery date'), { target: { value: '2027-01-15' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Proto Request' }))
    const dialog = await screen.findByRole('dialog')
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false) // still waiting on the confirm
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm Proto Request' }))

    const link = await screen.findByRole('link', { name: 'View PW-000001' })
    expect(link.getAttribute('href')).toBe('/proto-work/pw1')
    expect(api.calls.find((c) => c.path === '/proto-requests/proto1/confirm')?.body).toEqual({
      agreedDeliveryDate: '2027-01-15',
    })
    expect(screen.queryByRole('heading', { name: 'Confirm' })).toBeNull()
  })

  it('surfaces a server error', async () => {
    // PMO also sees the (still-shown, pre-confirmation) AssignManufacturerControl
    // here - stub its picker too, so its own fetch doesn't fail and render an
    // unrelated alert this test would otherwise pick up instead.
    stubApi([
      route('GET', DETAIL, { body: readyToConfirm }),
      route('GET', '/manufacturers', { body: [ACTIVE_MANUFACTURER] }),
      route('POST', '/proto-requests/proto1/confirm', { status: 409, body: { error: 'Already confirmed' } }),
    ])
    renderApp(DETAIL, { session: pmoSession })
    await screen.findByRole('heading', { name: 'Confirm' })

    fireEvent.change(screen.getByLabelText('Agreed delivery date'), { target: { value: '2027-01-15' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Proto Request' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm Proto Request' }))

    expect((await screen.findByRole('alert')).textContent).toBe('Already confirmed')
  })

  // U4: the picker UX half - the API's own rejection (apps/api's
  // protoWork.test.ts) is the check that actually matters.
  it('rejects a typed-in past delivery date without submitting it', async () => {
    const api = stubApi([
      route('GET', DETAIL, { body: readyToConfirm }),
      route('GET', '/manufacturers', { body: [ACTIVE_MANUFACTURER] }),
    ])
    renderApp(DETAIL, { session: pmoSession })
    await screen.findByRole('heading', { name: 'Confirm' })

    const input = screen.getByLabelText('Agreed delivery date') as HTMLInputElement
    expect(input.min).not.toBe('')

    fireEvent.change(input, { target: { value: '2020-01-01' } })

    expect((await screen.findByRole('alert')).textContent).toMatch(/future/)
    expect(input.value).toBe('')
    expect((screen.getByRole('button', { name: 'Confirm Proto Request' }) as HTMLButtonElement).disabled).toBe(true)
    expect(api.calls.some((c) => c.path === '/proto-requests/proto1/confirm')).toBe(false)
  })
})

describe('no Stage 4 actions for roles with none', () => {
  const readyToConfirm = protoRequest(
    {},
    { manufacturerId: 'm1', manufacturer: ACTIVE_MANUFACTURER, poAttachment: poAttachment() },
  )

  it.each(['ENGINEERING', 'MANAGEMENT', 'PRODUCT_DESIGNER', 'MERCHANDISER'] as UserRole[])(
    '%s sees status but no action controls',
    async (role) => {
      const sessions = { ENGINEERING: engineeringSession, MANAGEMENT: managementSession, PRODUCT_DESIGNER: productDesignerSession, MERCHANDISER: merchandiserSession }
      stubApi([route('GET', DETAIL, { body: readyToConfirm })])
      renderApp(DETAIL, { session: sessions[role as keyof typeof sessions] })

      await screen.findByText('Acme Fabrication')
      expect(screen.queryByRole('heading', { name: /^(Assign|Reassign) manufacturer$/ })).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Upload PO' })).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Confirm' })).toBeNull()
    },
  )
})
