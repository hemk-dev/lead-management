import { inject, vi } from "vitest";

// ---- Environment for the app code (read lazily by lib/config.ts) ----
Object.assign(process.env, {
  DATABASE_URL: inject("testDatabaseUrl"),
  SMTP_HOST: "127.0.0.1",
  SMTP_SECURE: "false",
  SMTP_USER: "test",
  SMTP_PASS: "test",
  SMTP_FROM_EMAIL: "sender@agency.test",
  SMTP_FROM_NAME: "Test Sender",
  IMAP_HOST: "127.0.0.1",
  IMAP_SECURE: "false",
  IMAP_USER: "testuser",
  IMAP_PASS: "testpass",
  IMAP_MAILBOX: "INBOX",
  SEND_DELAY_SECONDS: "0",
  DAILY_SEND_LIMIT: "200",
  SEND_WINDOW_START_HOUR: "0",
  SEND_WINDOW_END_HOUR: "24",
  SCHEDULER_MODE: "queue",
  CRON_SECRET: "test-cron-secret",
  APP_URL: "http://app.test",
  TIMEZONE: "Asia/Kolkata",
  WORKER_BUDGET_SECONDS: "240",
});
delete process.env.ADMIN_USERNAME;
delete process.env.ADMIN_PASSWORD;

// ---- Next.js request-scoped APIs, replaced for plain Node ----

/** Callbacks registered with after(); run them with drainAfter() (tests/helpers/next.ts). */
const g = globalThis as unknown as { __afterQueue?: Array<() => unknown> };
g.__afterQueue ??= [];

vi.mock("next/server", () => ({
  after: (fn: () => unknown) => {
    (globalThis as unknown as { __afterQueue: Array<() => unknown> }).__afterQueue.push(fn);
  },
  connection: async () => {},
}));

vi.mock("next/cache", () => ({
  refresh: () => {},
  revalidatePath: () => {},
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    const err = new Error(`NEXT_REDIRECT:${url}`) as Error & { redirectTo: string };
    err.redirectTo = url;
    throw err;
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("next/headers", () => {
  const jar = new Map<string, string>();
  return {
    cookies: async () => ({
      get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
      set: (name: string, value: string) => void jar.set(name, value),
      delete: (name: string) => void jar.delete(name),
    }),
    headers: async () => new Headers(),
  };
});
