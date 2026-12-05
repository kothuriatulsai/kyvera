import { afterEach, describe, expect, it, vi } from "vitest";
import { businessToday, isPastOrPresentBusinessDate } from "../src/services/businessClock";

/**
 * U4 (ADR 0015 addendum): "today"/"tomorrow" must be read in the business
 * timezone (default Europe/London - NiTISI operates in the UK), not this
 * process's own UTC clock. London observes both GMT (UTC+0, winter) and
 * BST (UTC+1, summer), so these tests cover the boundary in both seasons -
 * a naive `new Date().toISOString().slice(0, 10)` implementation would get
 * the BST case wrong (London ahead of UTC) but happen to get the GMT case
 * right by coincidence (the offset is zero), which is exactly the kind of
 * thing that could hide a leftover-DST bug if only one season were tested.
 */
describe("business clock (U4, ADR 0015 addendum)", () => {
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.BUSINESS_TIMEZONE;
  });

  it("reads the London calendar date, not the UTC one, near midnight UTC during BST (summer, UTC+1)", () => {
    // 2026-07-15T23:30:00Z is 2026-07-16T00:30 in London (BST) - a new
    // calendar day there while UTC is still on the 15th.
    vi.setSystemTime(new Date("2026-07-15T23:30:00.000Z"));
    expect(businessToday()).toBe("2026-07-16");
  });

  it("agrees with the UTC calendar date earlier in the UTC day during BST, before the rollover", () => {
    // 2026-07-15T10:00:00Z is 2026-07-15T11:00 in London - same calendar
    // date on both sides, so there's nothing to disagree about yet.
    vi.setSystemTime(new Date("2026-07-15T10:00:00.000Z"));
    expect(businessToday()).toBe("2026-07-15");
  });

  it("rejects a date that is tomorrow in UTC but still today in London (BST)", () => {
    vi.setSystemTime(new Date("2026-07-15T23:30:00.000Z")); // London: 2026-07-16T00:30 BST
    // Business-today is 2026-07-16 here - confirming *for* 2026-07-16 must
    // be rejected (today itself doesn't count as "future"), even though a
    // UTC-only check would still see 2026-07-15 as "today" and wrongly
    // treat 2026-07-16 as tomorrow.
    expect(isPastOrPresentBusinessDate(new Date("2026-07-16"))).toBe(true);
    expect(isPastOrPresentBusinessDate(new Date("2026-07-17"))).toBe(false);
  });

  it("rejects a date that is today in UTC but already yesterday in London (BST)", () => {
    vi.setSystemTime(new Date("2026-07-15T23:30:00.000Z")); // London: 2026-07-16T00:30 BST
    // A UTC-only check would still call 2026-07-15 "today" (allowed as
    // neither past nor present); business-today has already moved past it.
    expect(isPastOrPresentBusinessDate(new Date("2026-07-15"))).toBe(true);
  });

  it("matches UTC exactly near midnight during GMT (winter, UTC+0) - no stale BST offset applied", () => {
    // 2026-01-15T23:30:00Z: London is on GMT (UTC+0) in January, so this is
    // still 2026-01-15T23:30 there too. A leftover "+1" from the BST case
    // above would wrongly roll this over to 2026-01-16.
    vi.setSystemTime(new Date("2026-01-15T23:30:00.000Z"));
    expect(businessToday()).toBe("2026-01-15");
  });

  it("agrees with the UTC calendar date during GMT generally", () => {
    vi.setSystemTime(new Date("2026-01-15T10:00:00.000Z"));
    expect(businessToday()).toBe("2026-01-15");
    expect(isPastOrPresentBusinessDate(new Date("2026-01-15"))).toBe(true);
    expect(isPastOrPresentBusinessDate(new Date("2026-01-16"))).toBe(false);
  });

  it("honors a BUSINESS_TIMEZONE override", () => {
    process.env.BUSINESS_TIMEZONE = "America/New_York";
    // 2026-12-04T03:00:00Z is still 2026-12-03T22:00 in America/New_York
    // (UTC-5 in December) - the opposite side of midnight from London.
    vi.setSystemTime(new Date("2026-12-04T03:00:00.000Z"));
    expect(businessToday()).toBe("2026-12-03");
  });
});
