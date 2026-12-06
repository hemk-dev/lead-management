import { vi } from "vitest";

const afterQueue = (globalThis as unknown as { __afterQueue: Array<() => unknown> }).__afterQueue;

/** Runs every after() callback, including ones queued while running (the worker hand-off chain). */
export async function drainAfter(maxRounds = 1000) {
  let rounds = 0;
  while (afterQueue.length) {
    if (++rounds > maxRounds) throw new Error("after() queue did not settle");
    const fn = afterQueue.shift()!;
    await fn();
  }
}

/** Calls a server action that ends with redirect() and returns the redirect target. */
export async function expectRedirect(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    const to = (err as { redirectTo?: string }).redirectTo;
    if (to) return to;
    throw err;
  }
  throw new Error("Expected a redirect");
}

export function form(fields: Record<string, string | string[]>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const item of Array.isArray(v) ? v : [v]) fd.append(k, item);
  }
  return fd;
}

/**
 * The send worker re-triggers itself with fetch(APP_URL/api/queue/process). In tests that call
 * is routed straight into the real route handler, so the whole hand-off chain runs in-process.
 * Returns a counter of worker invocations.
 */
export async function routeWorkerFetch() {
  const { POST } = await import("@/app/api/queue/process/route");
  const calls = { count: 0 };
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(`${process.env.APP_URL}/api/queue/process`)) {
      calls.count++;
      return POST(new Request(url, init));
    }
    throw new Error(`Unexpected fetch in tests: ${url}`);
  });
  return calls;
}
