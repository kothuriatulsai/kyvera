import type {
  ApprovalDecision,
  Project,
  ProtoRequest,
  ProtoWork,
  TechPackListItem,
  TechPackVersion,
  UserRole,
} from '@kyvera/shared-types'
import { describe, expect, it } from 'vitest'
import {
  canAssignManufacturer,
  canAssignMerchandiser,
  canBeRemovedFromProject,
  canCancelProject,
  canCancelTechPack,
  canCompleteProtoWork,
  canConfirm,
  canConfirmProtoRequest,
  canCreateProject,
  canCreateTechPack,
  canDecide,
  canDeleteManufacturer,
  canDeleteProject,
  canDeleteTechPack,
  canDeleteTechPackVersion,
  canDeleteUser,
  canManageManufacturers,
  canManageMembers,
  canPostProtoWorkUpdate,
  canReconfirmDeliveryDate,
  canRemark,
  canReopenProject,
  canSeeTechPacksSection,
  canUploadPo,
  canUploadVersion,
} from './sopPermissions'

const ALL_ROLES: UserRole[] = [
  'ADMIN',
  'FINANCE',
  'PMO',
  'PRODUCT_DESIGNER',
  'ENGINEERING',
  'MANAGEMENT',
  'MERCHANDISER',
]

describe('canCreateProject', () => {
  it.each(['PMO', 'ADMIN'] as UserRole[])('allows %s', (role) => {
    expect(canCreateProject(role)).toBe(true)
  })

  // Table-driven over every other role, including the old module's, so a role
  // added later can't silently gain this by accident.
  it.each(ALL_ROLES.filter((role) => role !== 'PMO' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canCreateProject(role)).toBe(false)
  })
})

describe('canCreateTechPack', () => {
  const protoProject: Pick<Project, 'phase'> = { phase: 'PROTO' }
  const bulkProject: Pick<Project, 'phase'> = { phase: 'BULK' }

  function techPack(overrides: Partial<Pick<TechPackListItem, 'phase' | 'voidedAt'>> = {}) {
    return { phase: 'PROTO' as const, voidedAt: null, ...overrides }
  }

  it.each(['PRODUCT_DESIGNER', 'ADMIN'] as UserRole[])(
    'allows %s when the Project has no TechPack yet',
    (role) => {
      expect(canCreateTechPack(role, protoProject, [])).toBe(true)
    },
  )

  it.each(ALL_ROLES.filter((role) => role !== 'PRODUCT_DESIGNER' && role !== 'ADMIN'))(
    'forbids %s regardless of TechPack state',
    (role) => {
      expect(canCreateTechPack(role, protoProject, [])).toBe(false)
    },
  )

  it('forbids a role that may otherwise create one when a non-voided TechPack already exists for the current phase', () => {
    const techPacks = [techPack({ phase: 'PROTO', voidedAt: null })]
    expect(canCreateTechPack('PRODUCT_DESIGNER', protoProject, techPacks)).toBe(false)
    expect(canCreateTechPack('ADMIN', protoProject, techPacks)).toBe(false)
  })

  it('allows it once that TechPack is voided', () => {
    const techPacks = [techPack({ phase: 'PROTO', voidedAt: '2026-10-01T00:00:00.000Z' })]
    expect(canCreateTechPack('PRODUCT_DESIGNER', protoProject, techPacks)).toBe(true)
  })

  it('allows it when the only non-voided TechPack is for a different phase', () => {
    const techPacks = [techPack({ phase: 'BULK', voidedAt: null })]
    expect(canCreateTechPack('PRODUCT_DESIGNER', protoProject, techPacks)).toBe(true)
    // ...and the symmetric case, since the rule checks the Project's *current* phase.
    expect(canCreateTechPack('PRODUCT_DESIGNER', bulkProject, [techPack({ phase: 'PROTO', voidedAt: null })])).toBe(
      true,
    )
  })
})

const USER = {
  id: 'u1',
  name: 'Someone',
  email: 'someone@kyvera.dev',
  isActive: true,
  mustChangePassword: false,
  createdAt: '2026-09-01T00:00:00.000Z',
  canDelete: true,
}

function version(decision?: ApprovalDecision, confirmed = false): TechPackVersion {
  return {
    id: 'v1',
    techPackId: 'tp1',
    versionNumber: 1,
    notes: null,
    uploadedById: USER.id,
    uploadedBy: { ...USER, role: 'PRODUCT_DESIGNER' },
    uploadedAt: USER.createdAt,
    attachments: [],
    remarks: [],
    confirmation: confirmed
      ? { id: 'c1', techPackVersionId: 'v1', confirmedById: USER.id, confirmedBy: { ...USER, role: 'ENGINEERING' }, confirmedAt: USER.createdAt }
      : null,
    approval: decision
      ? { id: 'ap1', techPackVersionId: 'v1', decision, decidedById: USER.id, decidedBy: { ...USER, role: 'MANAGEMENT' }, decidedAt: USER.createdAt, notes: null }
      : null,
    canDelete: false,
  }
}

function techPackState(voidedAt: string | null, versions: TechPackVersion[]) {
  return { voidedAt, versions }
}

describe('canUploadVersion', () => {
  it.each(['PRODUCT_DESIGNER', 'ADMIN'] as UserRole[])('allows %s on a fresh TechPack with zero versions', (role) => {
    expect(canUploadVersion(role, techPackState(null, []))).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PRODUCT_DESIGNER' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canUploadVersion(role, techPackState(null, []))).toBe(false)
  })

  it('forbids it once the TechPack is voided', () => {
    expect(canUploadVersion('PRODUCT_DESIGNER', techPackState('2026-10-01T00:00:00.000Z', [version()]))).toBe(false)
  })

  it('forbids it once any version is approved', () => {
    expect(canUploadVersion('PRODUCT_DESIGNER', techPackState(null, [version('APPROVED')]))).toBe(false)
  })

  it('allows it when a version was rejected (no new version could exist yet) but not approved', () => {
    // This is a hypothetical-state check only: a REJECTED decision always
    // voids the TechPack in the same transaction server-side, so this exact
    // combination (rejected, not voided) can't really occur - but the
    // function itself should judge purely on what it's given.
    expect(canUploadVersion('PRODUCT_DESIGNER', techPackState(null, [version('REJECTED')]))).toBe(true)
  })
})

describe('canRemark', () => {
  it.each(['ENGINEERING', 'PRODUCT_DESIGNER', 'ADMIN'] as UserRole[])('allows %s', (role) => {
    expect(canRemark(role, { voidedAt: null })).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => !['ENGINEERING', 'PRODUCT_DESIGNER', 'ADMIN'].includes(role)))(
    'forbids %s',
    (role) => {
      expect(canRemark(role, { voidedAt: null })).toBe(false)
    },
  )

  it('forbids it once the TechPack is voided, even for an otherwise-allowed role', () => {
    expect(canRemark('ENGINEERING', { voidedAt: '2026-10-01T00:00:00.000Z' })).toBe(false)
  })
})

describe('canConfirm', () => {
  it('allows ENGINEERING when the latest version is unconfirmed', () => {
    expect(canConfirm('ENGINEERING', techPackState(null, [version()]), version())).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'ENGINEERING'))('forbids %s', (role) => {
    expect(canConfirm(role, techPackState(null, [version()]), version())).toBe(false)
  })

  it('forbids it once the latest version is already confirmed', () => {
    const confirmed = version(undefined, true)
    expect(canConfirm('ENGINEERING', techPackState(null, [confirmed]), confirmed)).toBe(false)
  })

  it('forbids it once the TechPack is voided', () => {
    expect(canConfirm('ENGINEERING', techPackState('2026-10-01T00:00:00.000Z', [version()]), version())).toBe(false)
  })

  it('forbids it once the TechPack is already approved', () => {
    const approved = version('APPROVED')
    expect(canConfirm('ENGINEERING', techPackState(null, [approved]), approved)).toBe(false)
  })
})

describe('canDecide', () => {
  it('allows MANAGEMENT once the latest version is confirmed', () => {
    const confirmed = version(undefined, true)
    expect(canDecide('MANAGEMENT', techPackState(null, [confirmed]), confirmed)).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'MANAGEMENT'))('forbids %s', (role) => {
    const confirmed = version(undefined, true)
    expect(canDecide(role, techPackState(null, [confirmed]), confirmed)).toBe(false)
  })

  it('forbids it while the latest version is still unconfirmed', () => {
    expect(canDecide('MANAGEMENT', techPackState(null, [version()]), version())).toBe(false)
  })

  it('forbids it once the TechPack is voided', () => {
    const confirmed = version(undefined, true)
    expect(canDecide('MANAGEMENT', techPackState('2026-10-01T00:00:00.000Z', [confirmed]), confirmed)).toBe(false)
  })

  it('forbids it once the TechPack is already approved', () => {
    const approvedAndConfirmed = version('APPROVED', true)
    expect(canDecide('MANAGEMENT', techPackState(null, [approvedAndConfirmed]), approvedAndConfirmed)).toBe(false)
  })

  it('forbids it while hasPendingNewerVersion is set, even though the given version is confirmed (ADR 0013)', () => {
    const confirmed = version(undefined, true)
    const pending = { ...techPackState(null, [confirmed]), hasPendingNewerVersion: true }
    expect(canDecide('MANAGEMENT', pending, confirmed)).toBe(false)
  })
})

describe('canCancelTechPack', () => {
  it.each(['PRODUCT_DESIGNER', 'ADMIN'] as UserRole[])('allows %s before any decision', (role) => {
    expect(canCancelTechPack(role, techPackState(null, [version()]))).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PRODUCT_DESIGNER' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canCancelTechPack(role, techPackState(null, [version()]))).toBe(false)
  })

  it('forbids it once already voided', () => {
    expect(canCancelTechPack('PRODUCT_DESIGNER', techPackState('2026-10-01T00:00:00.000Z', [version()]))).toBe(
      false,
    )
  })

  it('forbids it once any version is approved', () => {
    expect(canCancelTechPack('PRODUCT_DESIGNER', techPackState(null, [version('APPROVED')]))).toBe(false)
  })

  it('allows it with no versions at all', () => {
    expect(canCancelTechPack('PRODUCT_DESIGNER', techPackState(null, []))).toBe(true)
  })
})

describe('canDeleteTechPack', () => {
  it.each(['PRODUCT_DESIGNER', 'ADMIN'] as UserRole[])('allows %s when canDelete is true', (role) => {
    expect(canDeleteTechPack(role, { canDelete: true })).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PRODUCT_DESIGNER' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canDeleteTechPack(role, { canDelete: true })).toBe(false)
  })

  it('forbids it when the API says canDelete is false - never offered speculatively', () => {
    expect(canDeleteTechPack('PRODUCT_DESIGNER', { canDelete: false })).toBe(false)
  })
})

describe('canDeleteTechPackVersion', () => {
  it.each(['PRODUCT_DESIGNER', 'ADMIN'] as UserRole[])('allows %s when canDelete is true', (role) => {
    expect(canDeleteTechPackVersion(role, { canDelete: true })).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PRODUCT_DESIGNER' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canDeleteTechPackVersion(role, { canDelete: true })).toBe(false)
  })

  it('forbids it when the API says canDelete is false', () => {
    expect(canDeleteTechPackVersion('PRODUCT_DESIGNER', { canDelete: false })).toBe(false)
  })
})

describe('canManageMembers', () => {
  it.each(['PMO', 'ADMIN'] as UserRole[])('allows %s', (role) => {
    expect(canManageMembers(role)).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PMO' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canManageMembers(role)).toBe(false)
  })
})

describe('canCancelProject', () => {
  it.each(['PMO', 'ADMIN'] as UserRole[])('allows %s while ACTIVE', (role) => {
    expect(canCancelProject(role, { status: 'ACTIVE' })).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PMO' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canCancelProject(role, { status: 'ACTIVE' })).toBe(false)
  })

  it.each(['CANCELLED', 'COMPLETED'] as const)('forbids it once %s', (status) => {
    expect(canCancelProject('PMO', { status })).toBe(false)
  })
})

describe('canReopenProject', () => {
  it('allows ADMIN while CANCELLED', () => {
    expect(canReopenProject('ADMIN', { status: 'CANCELLED' })).toBe(true)
  })

  it('forbids PMO - narrower than the cancel gate', () => {
    expect(canReopenProject('PMO', { status: 'CANCELLED' })).toBe(false)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canReopenProject(role, { status: 'CANCELLED' })).toBe(false)
  })

  it.each(['ACTIVE', 'COMPLETED'] as const)('forbids it while %s - nothing to reopen', (status) => {
    expect(canReopenProject('ADMIN', { status })).toBe(false)
  })
})

describe('canDeleteProject', () => {
  it.each(['PMO', 'ADMIN'] as UserRole[])('allows %s when canDelete is true', (role) => {
    expect(canDeleteProject(role, { canDelete: true })).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PMO' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canDeleteProject(role, { canDelete: true })).toBe(false)
  })

  it('forbids it when the API says canDelete is false - never offered speculatively', () => {
    expect(canDeleteProject('PMO', { canDelete: false })).toBe(false)
  })
})

describe('canBeRemovedFromProject', () => {
  it.each(['ADMIN', 'MANAGEMENT'] as UserRole[])(
    'forbids removing a %s member - see-all roles are unaffected by membership',
    (role) => {
      expect(canBeRemovedFromProject(role)).toBe(false)
    },
  )

  // ADR 0017: PMO is project-scoped now, so removing one is a real
  // visibility change - this function allows it; whether a *specific* PMO
  // can be removed (the last-active-one guard) is a runtime count, not a
  // role check, and lives in ProjectTeam itself.
  it.each(ALL_ROLES.filter((role) => !['ADMIN', 'MANAGEMENT'].includes(role)))('allows removing %s', (role) => {
    expect(canBeRemovedFromProject(role)).toBe(true)
  })
})

describe('canSeeTechPacksSection', () => {
  it.each(ALL_ROLES.filter((role) => role !== 'FINANCE' && role !== 'MERCHANDISER'))('allows %s', (role) => {
    expect(canSeeTechPacksSection(role)).toBe(true)
  })

  it.each(['FINANCE', 'MERCHANDISER'] as UserRole[])('forbids %s - they never browse Tech Packs (ADR 0013)', (role) => {
    expect(canSeeTechPacksSection(role)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Slice B (ADR 0015): Manufacturer master, Proto Request Stage 4, Proto
// Work Stage 5.
// ---------------------------------------------------------------------------

function protoRequestStage4(
  overrides: Partial<{ manufacturerId: string | null; hasPo: boolean; confirmedAt: string | null }> = {},
) {
  const { hasPo = false, ...rest } = overrides
  return {
    manufacturerId: null,
    confirmedAt: null,
    ...rest,
    poAttachment: hasPo ? ({ id: 'a1' } as unknown as ProtoRequest['poAttachment']) : null,
  }
}

describe('canManageManufacturers', () => {
  it.each(['PMO', 'ADMIN'] as UserRole[])('allows %s', (role) => {
    expect(canManageManufacturers(role)).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PMO' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canManageManufacturers(role)).toBe(false)
  })
})

describe('canDeleteManufacturer', () => {
  it.each(['PMO', 'ADMIN'] as UserRole[])('allows %s when canDelete is true', (role) => {
    expect(canDeleteManufacturer(role, { canDelete: true })).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PMO' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canDeleteManufacturer(role, { canDelete: true })).toBe(false)
  })

  it('forbids it when the API says canDelete is false - never offered speculatively', () => {
    expect(canDeleteManufacturer('PMO', { canDelete: false })).toBe(false)
  })
})

describe('canAssignManufacturer', () => {
  it.each(['PMO', 'ADMIN'] as UserRole[])('allows %s before confirmation', (role) => {
    expect(canAssignManufacturer(role, protoRequestStage4())).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PMO' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canAssignManufacturer(role, protoRequestStage4())).toBe(false)
  })

  it('allows reassignment even once a manufacturer is already set', () => {
    expect(canAssignManufacturer('PMO', protoRequestStage4({ manufacturerId: 'm1' }))).toBe(true)
  })

  it('forbids it once confirmed', () => {
    expect(canAssignManufacturer('PMO', protoRequestStage4({ confirmedAt: '2026-11-08T00:00:00.000Z' }))).toBe(false)
  })
})

describe('canUploadPo', () => {
  it.each(['FINANCE', 'ADMIN'] as UserRole[])('allows %s once a manufacturer is assigned and no PO exists', (role) => {
    expect(canUploadPo(role, protoRequestStage4({ manufacturerId: 'm1' }))).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'FINANCE' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canUploadPo(role, protoRequestStage4({ manufacturerId: 'm1' }))).toBe(false)
  })

  it('forbids it before a manufacturer is assigned', () => {
    expect(canUploadPo('FINANCE', protoRequestStage4())).toBe(false)
  })

  it('forbids it once a PO already exists', () => {
    expect(
      canUploadPo('FINANCE', protoRequestStage4({ manufacturerId: 'm1', hasPo: true })),
    ).toBe(false)
  })

  it('forbids it once confirmed', () => {
    expect(
      canUploadPo(
        'FINANCE',
        protoRequestStage4({ manufacturerId: 'm1', confirmedAt: '2026-11-08T00:00:00.000Z' }),
      ),
    ).toBe(false)
  })
})

describe('canConfirmProtoRequest', () => {
  const ready = protoRequestStage4({ manufacturerId: 'm1', hasPo: true })

  it.each(['PMO', 'ADMIN'] as UserRole[])('allows %s once a manufacturer and PO are both set', (role) => {
    expect(canConfirmProtoRequest(role, ready)).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PMO' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canConfirmProtoRequest(role, ready)).toBe(false)
  })

  it('forbids it without a manufacturer', () => {
    expect(canConfirmProtoRequest('PMO', protoRequestStage4({ hasPo: true }))).toBe(false)
  })

  it('forbids it without a PO', () => {
    expect(canConfirmProtoRequest('PMO', protoRequestStage4({ manufacturerId: 'm1' }))).toBe(false)
  })

  it('forbids it once already confirmed', () => {
    expect(canConfirmProtoRequest('PMO', { ...ready, confirmedAt: '2026-11-08T00:00:00.000Z' })).toBe(false)
  })
})

function protoWork(overrides: Partial<Pick<ProtoWork, 'status' | 'assignedMerchandiserId'>> = {}) {
  return { status: 'QUEUED' as const, assignedMerchandiserId: null, ...overrides }
}

describe('canAssignMerchandiser', () => {
  it.each(['PMO', 'ADMIN'] as UserRole[])('allows %s while queued or assigned', (role) => {
    expect(canAssignMerchandiser(role, protoWork())).toBe(true)
    expect(canAssignMerchandiser(role, protoWork({ status: 'ASSIGNED' }))).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'PMO' && role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canAssignMerchandiser(role, protoWork())).toBe(false)
  })

  it('forbids it once completed', () => {
    expect(canAssignMerchandiser('PMO', protoWork({ status: 'COMPLETED' }))).toBe(false)
  })
})

describe('canReconfirmDeliveryDate', () => {
  it('allows the assigned Merchandiser', () => {
    const assigned = protoWork({ status: 'ASSIGNED', assignedMerchandiserId: 'u-merch' })
    expect(canReconfirmDeliveryDate('MERCHANDISER', 'u-merch', assigned)).toBe(true)
  })

  it('forbids a different Merchandiser who is only a Project member (ADR 0015 point 7)', () => {
    const assigned = protoWork({ status: 'ASSIGNED', assignedMerchandiserId: 'u-merch' })
    expect(canReconfirmDeliveryDate('MERCHANDISER', 'u-other-merch', assigned)).toBe(false)
  })

  it('forbids ADMIN too - no carve-in on this gate (revised 2026-11-10)', () => {
    const assigned = protoWork({ status: 'ASSIGNED', assignedMerchandiserId: 'u-merch' })
    expect(canReconfirmDeliveryDate('ADMIN', 'u-admin', assigned)).toBe(false)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'MERCHANDISER'))('forbids %s', (role) => {
    const assigned = protoWork({ status: 'ASSIGNED', assignedMerchandiserId: 'u-merch' })
    expect(canReconfirmDeliveryDate(role, 'u-merch', assigned)).toBe(false)
  })

  it('forbids the assignee once completed', () => {
    const completed = protoWork({ status: 'COMPLETED', assignedMerchandiserId: 'u-merch' })
    expect(canReconfirmDeliveryDate('MERCHANDISER', 'u-merch', completed)).toBe(false)
  })

  it('forbids a Merchandiser while nobody is assigned yet', () => {
    expect(canReconfirmDeliveryDate('MERCHANDISER', 'u-merch', protoWork())).toBe(false)
  })
})

describe('canPostProtoWorkUpdate', () => {
  const assigned = protoWork({ status: 'ASSIGNED', assignedMerchandiserId: 'u-merch' })

  it.each(['PMO', 'ENGINEERING'] as UserRole[])('allows %s with no ownership restriction', (role) => {
    expect(canPostProtoWorkUpdate(role, 'someone-else', assigned)).toBe(true)
  })

  it('allows the assigned Merchandiser', () => {
    expect(canPostProtoWorkUpdate('MERCHANDISER', 'u-merch', assigned)).toBe(true)
  })

  it('forbids a different Merchandiser who is only a Project member', () => {
    expect(canPostProtoWorkUpdate('MERCHANDISER', 'u-other-merch', assigned)).toBe(false)
  })

  it('forbids ADMIN - no carve-in on this gate either (revised 2026-11-10)', () => {
    expect(canPostProtoWorkUpdate('ADMIN', 'u-admin', assigned)).toBe(false)
  })

  it.each(ALL_ROLES.filter((role) => !['PMO', 'ENGINEERING', 'MERCHANDISER'].includes(role)))(
    'forbids %s',
    (role) => {
      expect(canPostProtoWorkUpdate(role, 'u-merch', assigned)).toBe(false)
    },
  )

  it('forbids everyone once completed, including PMO/ENGINEERING', () => {
    const completed = protoWork({ status: 'COMPLETED', assignedMerchandiserId: 'u-merch' })
    expect(canPostProtoWorkUpdate('PMO', 'u-pmo', completed)).toBe(false)
    expect(canPostProtoWorkUpdate('MERCHANDISER', 'u-merch', completed)).toBe(false)
  })
})

describe('canCompleteProtoWork', () => {
  it('allows the assigned Merchandiser once assigned', () => {
    const assigned = protoWork({ status: 'ASSIGNED', assignedMerchandiserId: 'u-merch' })
    expect(canCompleteProtoWork('MERCHANDISER', 'u-merch', assigned)).toBe(true)
  })

  it('forbids ADMIN even once assigned - no carve-in on this gate (revised 2026-11-10)', () => {
    const assigned = protoWork({ status: 'ASSIGNED', assignedMerchandiserId: 'u-merch' })
    expect(canCompleteProtoWork('ADMIN', 'u-admin', assigned)).toBe(false)
  })

  it('forbids a different Merchandiser who is only a Project member', () => {
    const assigned = protoWork({ status: 'ASSIGNED', assignedMerchandiserId: 'u-merch' })
    expect(canCompleteProtoWork('MERCHANDISER', 'u-other-merch', assigned)).toBe(false)
  })

  it('forbids it while still queued (nobody assigned yet) - a 409, not a 403, server-side', () => {
    expect(canCompleteProtoWork('MERCHANDISER', 'u-merch', protoWork({ assignedMerchandiserId: 'u-merch' }))).toBe(
      false,
    )
  })

  it('forbids it once already completed', () => {
    const completed = protoWork({ status: 'COMPLETED', assignedMerchandiserId: 'u-merch' })
    expect(canCompleteProtoWork('MERCHANDISER', 'u-merch', completed)).toBe(false)
  })
})

describe('canDeleteUser', () => {
  it('allows ADMIN when canDelete is true', () => {
    expect(canDeleteUser('ADMIN', { canDelete: true })).toBe(true)
  })

  it.each(ALL_ROLES.filter((role) => role !== 'ADMIN'))('forbids %s', (role) => {
    expect(canDeleteUser(role, { canDelete: true })).toBe(false)
  })

  it('forbids it when the API says canDelete is false - never offered speculatively', () => {
    expect(canDeleteUser('ADMIN', { canDelete: false })).toBe(false)
  })
})
