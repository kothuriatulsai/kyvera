import type {
  CreateQaResourceRequest,
  QaResourceCandidate,
  QaResourceMaster,
  UpdateQaResourceRequest,
} from '@kyvera/shared-types'
import { apiDelete, apiGet, apiPatch, apiPost } from './client'

const enc = encodeURIComponent

/** PMO/ADMIN only (ADR 0020 point 1) - the server 403s everyone else; the
 * web app gates the page itself with RequireRole, same as Manufacturers. */
export const fetchQaResources = (includeInactive = false) =>
  apiGet<QaResourceMaster[]>(includeInactive ? '/qa-resources?includeInactive=true' : '/qa-resources')

/** The narrow picker list also open to MERCHANDISER (ADR 0020 point 1) -
 * the assigner here (step 25) isn't PMO, unlike Manufacturer's own picker. */
export const fetchQaResourceCandidates = () => apiGet<QaResourceCandidate[]>('/qa-resources/candidates')

export const createQaResource = (body: CreateQaResourceRequest) => apiPost<QaResourceMaster>('/qa-resources', body)

export const updateQaResource = (id: string, body: UpdateQaResourceRequest) =>
  apiPatch<QaResourceMaster>(`/qa-resources/${enc(id)}`, body)

export const deactivateQaResource = (id: string) => apiPost<QaResourceMaster>(`/qa-resources/${enc(id)}/deactivate`)

export const reactivateQaResource = (id: string) => apiPost<QaResourceMaster>(`/qa-resources/${enc(id)}/reactivate`)

export const deleteQaResource = (id: string) => apiDelete(`/qa-resources/${enc(id)}`)
