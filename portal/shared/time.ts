/** All instants are UTC milliseconds. Dates and deadlines are read and shown in New York time. */
export const TZ = "America/New_York";
export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short",
});

export function etParts(ms: number) {
  const p = Object.fromEntries(parts.formatToParts(ms).map((x) => [x.type, x.value])) as Record<string, string>;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: Number(p.hour), weekday: p.weekday!, second: p.second! };
}

/** "2027-01-25T17:00" in New York -> UTC ms. Correct on both sides of a daylight saving change. */
export function etToMs(local: string): number {
  const [d, t = "00:00"] = local.split("T");
  const naive = Date.parse(`${d}T${t.length === 5 ? `${t}:00` : t}Z`);
  let guess = naive;
  for (let i = 0; i < 2; i++) {
    const p = etParts(guess);
    guess += naive - Date.parse(`${p.date}T${p.time}:${p.second}Z`);
  }
  return guess;
}
export const msToEtInput = (ms: number) => { const p = etParts(ms); return `${p.date}T${p.time}`; };
export const etDate = (ms: number) => etParts(ms).date;

/** Calendar arithmetic on YYYY-MM-DD strings. */
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** Monday of the week containing a date. Weeks are identified by this everywhere. */
export function weekOf(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((dow + 6) % 7));
}
/** The same wall-clock time n days later (not n*24 hours, which drifts across DST). */
export function etPlusDays(ms: number, n: number): number {
  const p = etParts(ms);
  return etToMs(`${addDays(p.date, n)}T${p.time}`);
}
export const fmt = (ms: number | null | undefined, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) =>
  ms == null ? "" : new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...opts }).format(ms);
export const fmtDate = (ms: number | null | undefined) => fmt(ms, { weekday: "short", month: "short", day: "numeric" });
/** A YYYY-MM-DD string as "Mon, Jan 25". */
export const fmtDay = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", weekday: "short" }).format(Date.parse(`${date}T00:00:00Z`));

/** In demo mode it is always partway through the October 26, 2026 G-Body, so every live feature has something to show. */
const DEMO_START = etToMs("2026-10-26T17:02");
export const demoClock = (now: number) => DEMO_START + (now % (50 * MIN));
