import type { CompleteShippingRequest, Shipping } from '@kyvera/shared-types'
import { apiGet, apiPost } from './client'

const enc = encodeURIComponent

// Stage 6's final output (ADR 0020) - auto-created, no standalone create
// endpoint. Reads are layer A only, through its own Quality Order.
export const fetchShipping = (id: string) => apiGet<Shipping>(`/shipping/${enc(id)}`)

/** Step 29: the assigned Merchandiser sets courier/tracking/expected
 * delivery date together, in one call - "completed" means exactly this
 * data entry, not that the sample has been received (ADR 0020 point 7). */
export const completeShipping = (id: string, body: CompleteShippingRequest) =>
  apiPost<Shipping>(`/shipping/${enc(id)}/complete`, body)
