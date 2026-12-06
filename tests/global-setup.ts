import { execSync, spawnSync } from "node:child_process";
import pg from "pg";
import type { TestProject } from "vitest/node";

const INSTANCE = "lead-manager-tests";

function run(cmd: string) {
  // `prisma dev` prints nothing when NODE_ENV=test or TEST is set (Vitest sets both).
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { NODE_ENV, TEST, ...env } = process.env;
  const r = spawnSync(cmd, { shell: true, encoding: "utf8", env: env as NodeJS.ProcessEnv });
  return `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
}

/** Finds the prisma dev connection string in CLI output (it may be wrapped in terminal hyperlinks). */
function findUrl(text: string) {
  return text.match(/postgres:\/\/[^\s\u0007\u001b]+\/template1\?sslmode=disable/)?.[0];
}

/** Starts (or reuses) a throwaway local Postgres with `prisma dev` and returns its URL. */
async function startLocalTestDb(): Promise<string> {
  let url = findUrl(run(`npx prisma dev -n ${INSTANCE} --detach`));
  for (let i = 0; !url && i < 10; i++) {
    // Already running or still starting: read it from the server list.
    const lines = run("npx prisma dev ls").split("\n");
    const at = lines.findIndex((l) => l.includes(INSTANCE));
    if (at >= 0) url = findUrl(lines.slice(at, at + 3).join("\n"));
    if (!url) await new Promise((r) => setTimeout(r, 1500));
  }
  if (!url) {
    throw new Error(
      "Could not start the test database (prisma dev). Set TEST_DATABASE_URL to a disposable Postgres database instead.",
    );
  }
  return url;
}

/**
 * Prepares an isolated test database:
 * - uses TEST_DATABASE_URL if set, otherwise starts a throwaway local Postgres with `prisma dev`
 * - wipes it and applies the real migrations
 * It never uses DATABASE_URL, so your real database is never touched.
 */
export default async function setup(project: TestProject) {
  const url = process.env.TEST_DATABASE_URL?.trim() || (await startLocalTestDb());
  if (process.env.DATABASE_URL && url === process.env.DATABASE_URL) {
    throw new Error("TEST_DATABASE_URL must not be the same as DATABASE_URL: tests wipe the database.");
  }

  // Fresh schema every run.
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await client.end();

  execSync("npx prisma migrate deploy", {
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: "" },
  });

  project.provide("testDatabaseUrl", url);
}

declare module "vitest" {
  export interface ProvidedContext {
    testDatabaseUrl: string;
  }
}
