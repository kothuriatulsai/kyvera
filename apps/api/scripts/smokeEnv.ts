import "dotenv/config";

// N10: the same "refuse unless the name ends in a safe suffix" pattern as
// tests/testEnv.ts's resolveTestDatabaseUrl - manual smoke testing must
// never run against the dev database (kyvera) by a typo'd/missing env var.

const DEFAULT_SMOKE_DATABASE_URL = "postgresql://kyvera:kyvera@localhost:5432/kyvera_smoke?schema=public";

export function resolveSmokeDatabaseUrl(): string {
  const raw = process.env.SMOKE_DATABASE_URL?.trim();
  const url = raw ? raw : DEFAULT_SMOKE_DATABASE_URL;

  const dbName = new URL(url).pathname.replace(/^\//, "");
  if (!dbName.endsWith("_smoke")) {
    throw new Error(
      `SMOKE_DATABASE_URL must point at a database whose name ends in "_smoke" (got "${dbName}") - ` +
        "refusing to run against it. This guards against a smoke-test reset or drop ever touching dev data.",
    );
  }
  return url;
}
