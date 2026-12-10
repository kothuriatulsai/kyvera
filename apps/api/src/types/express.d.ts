import type { Actor } from "../services/tokenService";

declare module "express-serve-static-core" {
  interface Request {
    /** Set by the `authenticate` middleware once a token has been verified. */
    actor?: Actor;
    /** Set alongside `actor` (ADR 0011); read by `requirePasswordChanged`. */
    mustChangePassword?: boolean;
    /** Set alongside `actor` (ADR 0012's `sid` claim) - the `UserSession`
     * this request's access token was minted for. Read by
     * `authService.changePassword` (N3) to know which session to keep
     * alive while revoking every other one. */
    sessionId?: string;
  }
}
