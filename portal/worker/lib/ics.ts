import { addDays } from "../../shared/time.ts";

/** One thing on a calendar. `day` is for something that lasts all day, like a birthday. */
export type CalEvent = { uid: string; title: string; about?: string; where?: string | null; link?: string; cancelled?: boolean } & ({ start: number; end: number } | { day: string });

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, ""), plainDay = (d: string) => d.replaceAll("-", "");
/** Text from people can't start a new line in the file, so it can't add events or fields of its own. */
const esc = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").replace(/([\\;,])/g, "\\$1").replaceAll("\n", "\\n");
const enc = new TextEncoder();
/** Lines hold 75 bytes at most. A longer one carries on after a space. */
function fold(line: string): string {
  let out = "", n = 0;
  for (const ch of line) { const b = enc.encode(ch).length; if (n + b > 75) { out += "\r\n "; n = 1; } out += ch; n += b; }
  return out;
}

/** A calendar file (RFC 5545) that Apple Calendar, Google Calendar and Outlook can subscribe to. */
export function calendarFile(name: string, events: CalEvent[], now: number): string {
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//EWB Cornell//Member Portal//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${esc(name)}`, "X-WR-TIMEZONE:America/New_York",
    // Asks apps to look again every hour. Apple Calendar listens, and Google decides for itself.
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
    ...events.flatMap((e) => ["BEGIN:VEVENT", `UID:${esc(e.uid)}@ewb-cornell-portal`, `DTSTAMP:${stamp(now)}`,
      ...("day" in e ? [`DTSTART;VALUE=DATE:${plainDay(e.day)}`, `DTEND;VALUE=DATE:${plainDay(addDays(e.day, 1))}`] : [`DTSTART:${stamp(e.start)}`, `DTEND:${stamp(e.end)}`]),
      `SUMMARY:${esc(e.cancelled ? `Canceled: ${e.title}` : e.title)}`, ...(e.where ? [`LOCATION:${esc(e.where)}`] : []),
      ...(e.about || e.link ? [`DESCRIPTION:${esc([e.about, e.link].filter(Boolean).join("\n"))}`] : []), ...(e.link ? [`URL:${e.link}`] : []),
      `STATUS:${e.cancelled ? "CANCELLED" : "CONFIRMED"}`, `TRANSP:${"day" in e || e.cancelled ? "TRANSPARENT" : "OPAQUE"}`, "END:VEVENT"]),
    "END:VCALENDAR", ""].map(fold).join("\r\n");
}
