import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { assertSafeToWipe, schemaOf, TEST_DATABASE_URL } from "./database";

/**
 * The Prisma CLI's entry file, run with this same Node. Not `npx prisma`:
 * on Windows npx is npx.cmd, which execFileSync cannot start without a shell.
 */
const PRISMA_CLI = path.join(
  path.dirname(createRequire(import.meta.url).resolve("prisma/package.json")),
  "build/index.js",
);

/**
 * Runs once before the db tests.
 *
 * `prisma migrate deploy` creates the test database if it is missing and
 * applies any migration it has not seen yet. Then every table is emptied, so
 * each run starts with no rows and ids from 1.
 *
 * Not `prisma migrate reset`: Prisma blocks that when an AI agent runs it, and
 * the tests should run the same way for everyone.
 */
export default async function setup() {
  assertSafeToWipe(TEST_DATABASE_URL);

  execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy"], {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: TEST_DATABASE_URL,
      DIRECT_URL: TEST_DATABASE_URL,
    },
  });

  // The schema the migrations just used, which is `public` unless the URL
  // names another with `?schema=`.
  const schema = schemaOf(TEST_DATABASE_URL);
  const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
  try {
    const tables = await prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = ${schema} AND tablename <> '_prisma_migrations'`;
    if (tables.length > 0) {
      const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
      const list = tables
        .map((t) => `${quote(schema)}.${quote(t.tablename)}`)
        .join(", ");
      await prisma.$executeRawUnsafe(
        `TRUNCATE ${list} RESTART IDENTITY CASCADE`,
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}
