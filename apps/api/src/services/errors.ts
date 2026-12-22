export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super(404, message);
    this.name = "NotFoundError";
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(400, message);
    this.name = "ValidationError";
  }
}

/** ADR 0019 (N8): the structured payload a blocked-action 409 can carry
 * alongside its plain message - every "last active role member"/"assigned
 * Merchandiser" guard in this codebase constructs one of these, never both
 * fields at once in practice (whichever kind of list the specific block is
 * actually naming). `app.ts`'s error handler spreads whichever is present
 * into the JSON body so the web app can render real links instead of just
 * parsing the message text. */
export interface ConflictDetails {
  projects?: { id: string; code: string; name: string }[];
  protoWorks?: { id: string; code: string }[];
  /** ADR 0020: an open Quality Order (or one with an incomplete Shipping)
   * assigned to the user a block is naming - same shape as `protoWorks`. */
  qualityOrders?: { id: string; code: string }[];
}

export class ConflictError extends AppError {
  constructor(
    message: string,
    public readonly details?: ConflictDetails,
  ) {
    super(409, message);
    this.name = "ConflictError";
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string) {
    super(403, message);
    this.name = "ForbiddenError";
  }
}

export class UnauthorizedError extends AppError {
  constructor(message: string) {
    super(401, message);
    this.name = "UnauthorizedError";
  }
}
