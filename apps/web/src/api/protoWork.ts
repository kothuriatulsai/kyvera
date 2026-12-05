import type {
  AddDeliveryConfirmationRequest,
  AddProtoWorkUpdateRequest,
  AssignProtoWorkRequest,
  ProtoWork,
  ProtoWorkStatus,
} from '@kyvera/shared-types'
import { apiGet, apiPost } from './client'

const enc = encodeURIComponent

// SOP domain, Stage 5 (ADR 0015). Reads are layer A only - no further
// gating here, same as proto-requests.ts.
export const fetchProtoWorkList = (projectId?: string, status?: ProtoWorkStatus) => {
  const params = new URLSearchParams()
  if (projectId) params.set('projectId', projectId)
  if (status) params.set('status', status)
  const query = params.toString()
  return apiGet<ProtoWork[]>(query ? `/proto-work?${query}` : '/proto-work')
}

export const fetchProtoWork = (id: string) => apiGet<ProtoWork>(`/proto-work/${enc(id)}`)

/** Step 20: PMO/ADMIN assigns (or reassigns) a Merchandiser from the Work Queue. */
export const assignMerchandiser = (id: string, body: AssignProtoWorkRequest) =>
  apiPost<ProtoWork>(`/proto-work/${enc(id)}/assign`, body)

/** Step 22: the assigned Merchandiser's periodic delivery-date reconfirmation. */
export const addDeliveryConfirmation = (id: string, body: AddDeliveryConfirmationRequest) =>
  apiPost<ProtoWork>(`/proto-work/${enc(id)}/delivery-confirmations`, body)

/** Step 21: a chat-style update, open to PMO/ENGINEERING/MERCHANDISER/ADMIN. */
export const addProtoWorkUpdate = (id: string, body: AddProtoWorkUpdateRequest) =>
  apiPost<ProtoWork>(`/proto-work/${enc(id)}/updates`, body)

/** Step 23: the assigned Merchandiser/ADMIN marks it done. */
export const completeProtoWork = (id: string) => apiPost<ProtoWork>(`/proto-work/${enc(id)}/complete`)
