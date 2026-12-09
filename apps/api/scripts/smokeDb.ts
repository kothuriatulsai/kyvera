import { execSync } from "node:child_process";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { Client } from "pg";
import { resolveSmokeDatabaseUrl } from "./smokeEnv";

const API_ROOT = path.resolve(__dirname, ".."); // apps/api - where prisma.config.ts lives

/**
 * N10: `npm run smoke:db:reset` / `npm run smoke:db:drop` - a dedicated
 * `kyvera_smoke` database for manual browser testing, so it never leaves
 * junk in the real dev database (`kyvera`). Same safety guard as the
 * automated test suite's `kyvera_test` (tests/globalSetup.ts), but unlike
 * that one, `reset` also reseeds - a manual smoke session needs real
 * logins (pmo@, designer@, ...), where an automated test run signs in
 * through its own per-test `createTestUser` helper instead.
 */
async function main() {
  const mode = process.argv[2];
  if (mode !== "reset" && mode !== "drop") {
    throw new Error('Usage: tsx scripts/smokeDb.ts <reset|drop>');
  }

  const smokeDatabaseUrl = resolveSmokeDatabaseUrl(); // throws if not a "_smoke" database

  if (mode === "reset") {
    await ensureDatabaseExists(smokeDatabaseUrl);
    runMigrations(smokeDatabaseUrl);
    await truncateDatabase(smokeDatabaseUrl);
    runSeed(smokeDatabaseUrl);
    console.log(`Smoke database ready: ${smokeDatabaseUrl}`);
  } else {
    await dropDatabase(smokeDatabaseUrl);
    console.log(`Smoke database dropped: ${smokeDatabaseUrl}`);
  }
}

async function ensureDatabaseExists(smokeDatabaseUrl: string) {
  const dbName = new URL(smokeDatabaseUrl).pathname.replace(/^\//, "");
  const adminUrl = new URL(smokeDatabaseUrl);
  adminUrl.pathname = "/postgres"; // the standard always-present maintenance database

  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (rowCount === 0) {
      // Database names can't be parameterized (they're identifiers, not
      // values) - safe here regardless, since resolveSmokeDatabaseUrl
      // already checked this name ends in "_smoke", not arbitrary input.
      await client.query(`CREATE DATABASE "${dbName}"`);
    }
  } finally {
    await client.end();
  }
}

function runMigrations(smokeDatabaseUrl: string) {
  execSync("npx prisma migrate deploy", {
    cwd: API_ROOT,
    env: { ...process.env, DATABASE_URL: smokeDatabaseUrl },
    stdio: "inherit",
  });
}

async function truncateDatabase(smokeDatabaseUrl: string) {
  const adapter = new PrismaPg({ connectionString: smokeDatabaseUrl });
  const prisma = new PrismaClient({ adapter });
  try {
    const tables = await prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename != '_prisma_migrations'
    `;
    if (tables.length === 0) return;
    const tableList = tables.map((t) => `"${t.tablename}"`).join(", ");
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`);
  } finally {
    await prisma.$disconnect();
  }
}

function runSeed(smokeDatabaseUrl: string) {
  execSync("npx tsx src/prisma/seed.ts", {
    cwd: API_ROOT,
    env: { ...process.env, DATABASE_URL: smokeDatabaseUrl },
    stdio: "inherit",
  });
}

async function dropDatabase(smokeDatabaseUrl: string) {
  const dbName = new URL(smokeDatabaseUrl).pathname.replace(/^\//, "");
  const adminUrl = new URL(smokeDatabaseUrl);
  adminUrl.pathname = "/postgres";

  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    // Terminate any connections still open on the smoke database (e.g. a
    // forgotten `npx prisma studio`) - DROP DATABASE refuses otherwise.
    await client.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [dbName],
    );
    await client.query(`DROP DATABASE IF EXISTS "${dbName}"`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
