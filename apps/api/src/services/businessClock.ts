import { calendarDateIn } from "@kyvera/shared-types";
import { getBusinessTimezone } from "../config";

/**
 * U4 (ADR 0015 addendum): every "is this date in the past" check in the SOP
 * domain - Stage 4's agreed delivery date, Stage 5's reconfirmed delivery
 * date - is evaluated against "today" in the business timezone
 * (`config.getBusinessTimezone`), not this process's own UTC clock. A
 * date-only value (from `requireDate`, originally an `<input type="date">`)
 * carries no time-of-day to re-interpret through a timezone - it already
 * names one unambiguous calendar day - so it's compared as a bare
 * `YYYY-MM-DD` string rather than re-read through `calendarDateIn`.
 *
 * This is deliberately *not* used by `taskService.merchandiserTasks`'
 * staleness check (U3's "is this RECONFIRM_DELIVERY_DATE task overdue"):
 * that compares elapsed wall-clock time against an interval in days, not
 * two calendar dates, so it isn't biased by which timezone "now" is read
 * in the way a calendar-date comparison would be.
 */
export function businessToday(): string {
  return calendarDateIn(getBusinessTimezone());
}

/** U4's decision: "future" means tomorrow-or-later - today itself doesn't
 * count. */
export function isPastOrPresentBusinessDate(date: Date): boolean {
  return date.toISOString().slice(0, 10) <= businessToday();
}
