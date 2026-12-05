import type { AssignManufacturerRequest, ConfirmProtoRequestRequest, ProtoRequest } from '@kyvera/shared-types'
import { apiGet, apiPost, apiPostMultipart } from './client'

const enc = encodeURIComponent

export const fetchProtoRequests = (projectId?: string) =>
  apiGet<ProtoRequest[]>(projectId ? `/proto-requests?projectId=${enc(projectId)}` : '/proto-requests')

export const fetchProtoRequest = (id: string) => apiGet<ProtoRequest>(`/proto-requests/${enc(id)}`)

// Stage 4 (ADR 0015) - populated progressively; see ProtoRequest's own doc comment.

/** Steps 15-16: PMO/ADMIN assigns (or, before confirmation, reassigns) the manufacturer. */
export const assignManufacturer = (id: string, body: AssignManufacturerRequest) =>
  apiPost<ProtoRequest>(`/proto-requests/${enc(id)}/manufacturer`, body)

/** Step 17: FINANCE/ADMIN uploads exactly one PO document. */
export const uploadPo = (id: string, file: File) => {
  const form = new FormData()
  form.append('files', file)
  return apiPostMultipart<ProtoRequest>(`/proto-requests/${enc(id)}/po`, form)
}

/** Step 19: PMO/ADMIN confirms, requires a manufacturer and PO already set.
 * Creates a ProtoWork and releases it to the Work Queue. */
export const confirmProtoRequest = (id: string, body: ConfirmProtoRequestRequest) =>
  apiPost<ProtoRequest>(`/proto-requests/${enc(id)}/confirm`, body)
