export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Hours = Partial<Record<(typeof DAYS)[number], [string, string] | null>>;

function parts(date: Date, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
    }).formatToParts(date).map((x) => [x.type, x.value]),
  );
  return {
    day: p.weekday.toLowerCase().slice(0, 3) as (typeof DAYS)[number],
    time: `${p.hour}:${p.minute}`,
    date: `${p.year}-${p.month}-${p.day}`,
  };
}

/** null when the business has not set any hours. */
export function isOpen(hours: Hours, timeZone: string, at = new Date()): boolean | null {
  if (!Object.values(hours).some(Boolean)) return null;
  const now = parts(at, timeZone);
  const range = hours[now.day];
  if (range && range[0] <= range[1]) return now.time >= range[0] && now.time < range[1];
  if (range && now.time >= range[0]) return true; // open past midnight
  const yesterday = hours[DAYS[(DAYS.indexOf(now.day) + 6) % 7]];
  return !!yesterday && yesterday[0] > yesterday[1] && now.time < yesterday[1];
}

export function describeHours(hours: Hours): string {
  if (!Object.values(hours).some(Boolean)) return "Not provided";
  return DAYS.map((d) => `${d[0].toUpperCase()}${d.slice(1)}: ${hours[d] ? hours[d]!.join("–") : "closed"}`).join("; ");
}

export const formatDateTime = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "full", timeStyle: "short" }).format(d);

/** Interprets "2026-05-01T14:30" as wall-clock time in the given zone. */
export function zonedToUtc(local: string, timeZone: string): Date | null {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let guess = wall;
  for (let i = 0; i < 2; i++) {
    const p = parts(new Date(guess), timeZone);
    const [y, mo, d] = p.date.split("-").map(Number);
    const [h, mi] = p.time.split(":").map(Number);
    guess += wall - Date.UTC(y, mo - 1, d, h, mi);
  }
  return Number.isNaN(guess) ? null : new Date(guess);
}

/** A moment `n` days from now (negative for the past). */
export const daysFromNow = (n: number) => new Date(Date.now() + n * 864e5);
