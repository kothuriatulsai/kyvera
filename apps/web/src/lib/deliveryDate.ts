import { BUSINESS_TIMEZONE, calendarDateIn } from '@kyvera/shared-types'

/**
 * U4 (ADR 0015 addendum): "future" means tomorrow-or-later in the business
 * timezone - today itself doesn't count. This is the UX half only (picker
 * `min`, clearing a typed-in past date) - the API's own rejection in
 * `confirmProtoRequest`/`addDeliveryConfirmation` is the check that
 * actually matters, since this can be bypassed (direct API call, old
 * cached JS). See `BUSINESS_TIMEZONE`'s own comment for why the web app
 * always validates against that literal constant rather than whatever the
 * API's `BUSINESS_TIMEZONE` env var might be overridden to.
 */

/** The earliest date the delivery-date pickers allow: tomorrow, read in the business timezone. */
export function earliestAllowedDeliveryDate(): string {
  const today = calendarDateIn(BUSINESS_TIMEZONE)
  const tomorrow = new Date(`${today}T00:00:00.000Z`)
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  return tomorrow.toISOString().slice(0, 10)
}

/** `dateStr` is a bare `YYYY-MM-DD` (an `<input type="date">`'s own value) - compared directly, since it already names one unambiguous calendar day. */
export function isPastOrPresentDeliveryDate(dateStr: string): boolean {
  return dateStr <= calendarDateIn(BUSINESS_TIMEZONE)
}
