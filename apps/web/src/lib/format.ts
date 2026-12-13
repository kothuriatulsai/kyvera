import type { ProjectPhase, ProjectStatus, UserRole } from '@kyvera/shared-types'

export function formatDate(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

/** U1: shown next to each file in a multi-file picker's selection list. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`
  const mb = kb / 1024
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`
}

export const PROJECT_PHASE_LABELS: Record<ProjectPhase, string> = {
  PROTO: 'Proto',
  BULK: 'Bulk',
}

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  ACTIVE: 'Active',
  COMPLETED: 'Completed',
  // ADR 0018 (D1).
  CANCELLED: 'Cancelled',
}

/** Human-readable role names for the Users page's role picker - the raw
 * `UserRole` values (`PRODUCT_DESIGNER`) are identifiers, not copy. */
export const USER_ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Admin',
  FINANCE: 'Finance',
  PMO: 'PMO',
  PRODUCT_DESIGNER: 'Product Designer',
  ENGINEERING: 'Engineering',
  MANAGEMENT: 'Management',
  MERCHANDISER: 'Merchandiser',
}
