import type {
  AddQualityOrderUpdateRequest,
  AssignQaResourceRequest,
  DecideQualityOrderRequest,
  QaInspectionResult,
  QualityOrder,
  ReassignQualityOrderMerchandiserRequest,
  SetReinspectionDateRequest,
} from '@kyvera/shared-types'
import { apiGet, apiPost, apiPostMultipart } from './client'

const enc = encodeURIComponent

// SOP domain, Stage 6 (ADR 0020). Reads are layer A only - no further
// gating here, same as proto-work.ts.
export const fetchQualityOrderList = (projectId?: string) =>
  apiGet<QualityOrder[]>(projectId ? `/quality-orders?projectId=${enc(projectId)}` : '/quality-orders')

export const fetchQualityOrder = (id: string) => apiGet<QualityOrder>(`/quality-orders/${enc(id)}`)

/** Step 25: the assigned Merchandiser assigns/reassigns the QA resource. */
export const assignQaResource = (id: string, body: AssignQaResourceRequest) =>
  apiPost<QualityOrder>(`/quality-orders/${enc(id)}/qa-resource`, body)

export interface EnterInspectionResultInput {
  outcome: QaInspectionResult
  notes?: string
  files: File[]
}

/** Step 26: outcome + notes + zero or more report files, in one multipart
 * request. A `FAIL` outcome moves the Quality Order straight to `REWORK`
 * (ADR 0020 point 2a) - there is no separate "submit" step for it to reach. */
export const enterInspectionResult = (id: string, { outcome, notes, files }: EnterInspectionResultInput) => {
  const form = new FormData()
  form.append('outcome', outcome)
  if (notes) form.append('notes', notes)
  for (const file of files) form.append('files', file)
  return apiPostMultipart<QualityOrder>(`/quality-orders/${enc(id)}/inspection-result`, form)
}

/** Step 27: only once a PASS inspection result is recorded. */
export const submitQualityOrder = (id: string) => apiPost<QualityOrder>(`/quality-orders/${enc(id)}/submit`)

/** §13's dual sign-off - exactly PRODUCT_DESIGNER or PMO; the caller's own
 * role decides which decision slot this fills. */
export const decideQualityOrder = (id: string, body: DecideQualityOrderRequest) =>
  apiPost<QualityOrder>(`/quality-orders/${enc(id)}/decision`, body)

/** Rework (ADR 0020 point 2b, SOP silent): the assigned Merchandiser's
 * expected re-inspection date. */
export const setReinspectionDate = (id: string, body: SetReinspectionDateRequest) =>
  apiPost<QualityOrder>(`/quality-orders/${enc(id)}/rework/reinspection-date`, body)

/** The assigned Merchandiser's chat/update log - MERCHANDISER only, unlike
 * Proto Work's own update thread. */
export const addQualityOrderUpdate = (id: string, body: AddQualityOrderUpdateRequest) =>
  apiPost<QualityOrder>(`/quality-orders/${enc(id)}/updates`, body)

/** ADR 0020 point 4: PMO/ADMIN's fix for a Quality Order whose assigned
 * Merchandiser was deactivated after their Proto Work completed - works at
 * any status. */
export const reassignQualityOrderMerchandiser = (id: string, body: ReassignQualityOrderMerchandiserRequest) =>
  apiPost<QualityOrder>(`/quality-orders/${enc(id)}/reassign-merchandiser`, body)
