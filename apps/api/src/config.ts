import { BUSINESS_TIMEZONE } from "@kyvera/shared-types";

const MIN_JWT_SECRET_LENGTH = 32;
// ADR 0012: short-lived by design now that a refresh token can silently
// mint a new one - the old 1-hour default assumed there was no refresh flow.
const DEFAULT_ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

/**
 * Read lazily (not at import time) so tests and tooling can import the app
 * without a secret, but validated by `assertAuthConfig` at startup so a
 * misconfigured deployment fails on boot rather than on the first login.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is not set — see apps/api/.env.example");
  }
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(`JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters`);
  }
  return secret;
}

export function getAccessTokenTtlSeconds(): number {
  const raw = process.env.JWT_EXPIRES_IN_SECONDS;
  if (raw === undefined || raw === "") return DEFAULT_ACCESS_TOKEN_TTL_SECONDS;

  const seconds = Number(raw);
  if (!Number.isInteger(seconds) || seconds <= 0) {
    throw new Error("JWT_EXPIRES_IN_SECONDS must be a positive integer");
  }
  return seconds;
}

const DEFAULT_ALLOWED_ORIGINS = ["http://localhost:5173"]; // the Vite dev server

/**
 * The browser origins allowed to call this API (CORS). An explicit list, never a
 * wildcard: requests carry a bearer token, and "any site may read the responses"
 * is not something to opt into by accident. Comma-separated in
 * `CORS_ALLOWED_ORIGINS`; defaults to the Vite dev origin.
 */
export function getAllowedOrigins(): string[] {
  const raw = process.env.CORS_ALLOWED_ORIGINS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_ALLOWED_ORIGINS;

  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
    .map((entry) => {
      if (entry === "*") {
        throw new Error("CORS_ALLOWED_ORIGINS must list explicit origins, not a wildcard");
      }
      // An origin is scheme + host (+ port): no path, no trailing slash. Browsers
      // send it in exactly that form, so anything else could never match.
      let origin: string;
      try {
        origin = new URL(entry).origin;
      } catch {
        throw new Error(`CORS_ALLOWED_ORIGINS has an invalid origin: ${entry}`);
      }
      if (origin !== entry) {
        throw new Error(
          `CORS_ALLOWED_ORIGINS entries must be bare origins like ${origin}, got: ${entry}`,
        );
      }
      return origin;
    });
}

const DEFAULT_IDLE_TIMEOUT_SECONDS = 30 * 60;

/**
 * ADR 0012: a refresh fails once this long has passed since the session was
 * last actively kept alive (`UserSession.lastUsedAt`, updated only on a
 * successful refresh, not on ordinary API calls).
 */
export function getIdleTimeoutSeconds(): number {
  const raw = process.env.REFRESH_IDLE_TIMEOUT_SECONDS;
  if (raw === undefined || raw === "") return DEFAULT_IDLE_TIMEOUT_SECONDS;

  const seconds = Number(raw);
  if (!Number.isInteger(seconds) || seconds <= 0) {
    throw new Error("REFRESH_IDLE_TIMEOUT_SECONDS must be a positive integer");
  }
  return seconds;
}

const DEFAULT_ABSOLUTE_SESSION_TTL_SECONDS = 12 * 60 * 60;

/**
 * ADR 0012: how long a session can be kept alive by refreshing at all,
 * measured from login - fixed at session creation, never extended by
 * rotation, regardless of how recently it was used.
 */
export function getAbsoluteSessionTtlSeconds(): number {
  const raw = process.env.REFRESH_ABSOLUTE_TTL_SECONDS;
  if (raw === undefined || raw === "") return DEFAULT_ABSOLUTE_SESSION_TTL_SECONDS;

  const seconds = Number(raw);
  if (!Number.isInteger(seconds) || seconds <= 0) {
    throw new Error("REFRESH_ABSOLUTE_TTL_SECONDS must be a positive integer");
  }
  return seconds;
}

export function assertAuthConfig(): void {
  getJwtSecret();
  getAccessTokenTtlSeconds();
  getAllowedOrigins();
  getIdleTimeoutSeconds();
  getAbsoluteSessionTtlSeconds();
}

/**
 * U4 (ADR 0015 addendum): the timezone "today"/"tomorrow" is evaluated in
 * for every delivery-date past-date rejection in the SOP domain - not this
 * process's own UTC clock. Defaults to the same `BUSINESS_TIMEZONE` constant
 * the web app validates against (`@kyvera/shared-types`); overridable here
 * for ops flexibility, but the web app has no way to learn about an
 * override, so changing this in practice isn't expected - see the ADR.
 */
export function getBusinessTimezone(): string {
  const raw = process.env.BUSINESS_TIMEZONE;
  const timeZone = raw === undefined || raw.trim() === "" ? BUSINESS_TIMEZONE : raw;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone });
  } catch {
    throw new Error(`BUSINESS_TIMEZONE is not a recognized IANA timezone: ${timeZone}`);
  }
  return timeZone;
}

const DEFAULT_UPLOADS_DIR = "uploads";

/**
 * Where `LocalDiskStorage` (ADR 0008) writes attachment bytes. A relative
 * value resolves against `apps/api/` (the process cwd in dev/CI/Docker), the
 * same convention as `schema.prisma`'s path.
 */
export function getUploadsDir(): string {
  const raw = process.env.UPLOADS_DIR;
  return raw === undefined || raw.trim() === "" ? DEFAULT_UPLOADS_DIR : raw;
}

const DEFAULT_DELIVERY_RECONFIRMATION_INTERVAL_DAYS = 7;

/**
 * ADR 0015: how often "My tasks" prompts the assigned Merchandiser to
 * reconfirm a Proto Work's delivery date (step 22) - the SOP only says
 * "regular intervals", so this stayed a judgment call even after moving
 * here from a bare constant in `taskService.ts`; making it env-configurable
 * doesn't make it any less one, just easier to revisit without a deploy.
 */
export function getDeliveryReconfirmationIntervalDays(): number {
  const raw = process.env.DELIVERY_RECONFIRMATION_INTERVAL_DAYS;
  if (raw === undefined || raw === "") return DEFAULT_DELIVERY_RECONFIRMATION_INTERVAL_DAYS;

  const days = Number(raw);
  if (!Number.isInteger(days) || days <= 0) {
    throw new Error("DELIVERY_RECONFIRMATION_INTERVAL_DAYS must be a positive integer");
  }
  return days;
}
