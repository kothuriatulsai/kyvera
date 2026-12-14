import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { getAllowedOrigins } from "./config";
import { routes } from "./routes";
import { AppError, ConflictError } from "./services/errors";

export function createApp(): Express {
  const app = express();

  // An explicit allowlist, not the wildcard default: the API takes bearer tokens.
  // An origin that isn't on it gets no CORS response headers of any kind (the CORS
  // layer is skipped entirely), so a browser refuses to hand the response to the
  // calling page. Requests with no Origin header (curl, server-to-server) are not
  // browsers and are unaffected.
  const allowedOrigins = getAllowedOrigins();
  const corsForAllowedOrigins = cors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "PATCH", "DELETE"],
    allowedHeaders: ["Authorization", "Content-Type"],
    maxAge: 600, // let browsers cache the preflight for 10 minutes
    // ADR 0012: the refresh/logout cookie is only useful if the browser is
    // allowed to send it cross-origin (the web app and API run on different
    // ports even in dev) and allowed to see the response. Still never a
    // wildcard origin above - credentials + "*" isn't valid per the Fetch
    // spec anyway, and this was already an explicit allowlist.
    credentials: true,
  });
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedOrigins.includes(origin)) {
      next();
      return;
    }
    corsForAllowedOrigins(req, res, next);
  });
  app.use(express.json());
  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use(routes);

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "Not found" });
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express requires 4-arg error middleware
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      if (err.statusCode === 401) {
        res.set("WWW-Authenticate", "Bearer");
      }
      // ADR 0019 (N8): a blocked-action 409 can carry structured detail
      // (which Projects/Proto Works it's naming) alongside the plain
      // message - additive, so every existing caller that only reads
      // `error` keeps working unchanged.
      const details = err instanceof ConflictError ? err.details : undefined;
      res.status(err.statusCode).json({ error: err.message, ...details });
      return;
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      res.status(404).json({ error: "Record not found" });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
