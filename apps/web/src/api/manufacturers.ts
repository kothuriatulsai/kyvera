import type { CreateManufacturerRequest, ManufacturerMaster, UpdateManufacturerRequest } from '@kyvera/shared-types'
import { apiDelete, apiGet, apiPatch, apiPost } from './client'

const enc = encodeURIComponent

/** PMO/ADMIN only (ADR 0015) - the server 403s everyone else; the web app
 * gates the page itself with RequireRole so this is never even called by
 * anyone who'd get that 403. */
export const fetchManufacturers = (includeInactive = false) =>
  apiGet<ManufacturerMaster[]>(includeInactive ? '/manufacturers?includeInactive=true' : '/manufacturers')

export const createManufacturer = (body: CreateManufacturerRequest) =>
  apiPost<ManufacturerMaster>('/manufacturers', body)

export const updateManufacturer = (id: string, body: UpdateManufacturerRequest) =>
  apiPatch<ManufacturerMaster>(`/manufacturers/${enc(id)}`, body)

export const deactivateManufacturer = (id: string) =>
  apiPost<ManufacturerMaster>(`/manufacturers/${enc(id)}/deactivate`)

export const reactivateManufacturer = (id: string) =>
  apiPost<ManufacturerMaster>(`/manufacturers/${enc(id)}/reactivate`)

export const deleteManufacturer = (id: string) => apiDelete(`/manufacturers/${enc(id)}`)
