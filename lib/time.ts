// Time-zone aware helpers. Servers on Vercel run in UTC, so "today" (daily limit)
// and the sending window use the TIMEZONE env var (IANA name, e.g. "Asia/Kolkata").

export function appTimeZone(): string | undefined {
  const tz = process.env.TIMEZONE?.trim();
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    console.warn(`[time] invalid TIMEZONE "${tz}", using server time zone`);
    return undefined;
  }
}

function parts(date: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    second: Number(p.second),
  };
}

/** Offset (ms) between the time zone's wall clock and UTC at the given instant. */
function offsetMs(date: Date, timeZone: string) {
  const p = parts(date, timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(date.getTime() / 1000) * 1000;
}

/** Current hour (0-23) in the app time zone. */
export function currentHour(now = new Date()): number {
  const tz = appTimeZone();
  return tz ? parts(now, tz).hour : now.getHours();
}

/** Midnight at the start of today, in the app time zone. */
export function startOfToday(now = new Date()): Date {
  const tz = appTimeZone();
  if (!tz) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d;
  }
  const p = parts(now, tz);
  const guess = Date.UTC(p.year, p.month - 1, p.day);
  // Correct for the zone offset at that moment (handles DST changes too).
  return new Date(guess - offsetMs(new Date(guess), tz));
}

/** End of today (exclusive) in the app time zone. */
export function endOfToday(now = new Date()): Date {
  const start = startOfToday(now);
  // Next day's midnight: step 26h ahead then take that day's start (DST-safe).
  return startOfToday(new Date(start.getTime() + 26 * 60 * 60 * 1000));
}
