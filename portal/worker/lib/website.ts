import { linkedInUrl } from "../../shared/forms.ts";
import type { SiteProfile } from "../../shared/website.ts";

/** The public Members page. Reading it live means the form always shows what visitors see, with no second copy to keep up to date. */
export const MEMBERS_PAGE = "https://ewbcornell.org/members/";
export interface Card extends SiteProfile { netid: string; name: string }

const NAMED: Record<string, string> = { quot: '"', amp: "&", lt: "<", gt: ">", apos: "'", nbsp: " " };
const plain = (s: string) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (all, hex, dec, name) => { const n = hex ? parseInt(hex, 16) : dec ? Number(dec) : 0; return name ? NAMED[name.toLowerCase()] ?? all : n && n <= 0x10ffff ? String.fromCodePoint(n) : all; });
const nameKey = (s: string) => s.normalize("NFD").replace(/[^a-z]/gi, "").toLowerCase();

/** Every member card holds its whole profile in a data-member attribute. */
export function readCards(page: string): Card[] {
  const people = new Map<string, Card>();
  for (const [, raw] of page.matchAll(/\sdata-member="([^"]*)"/g)) {
    let d: Record<string, unknown>;
    try { d = JSON.parse(plain(raw!)) as Record<string, unknown>; } catch { continue; }
    const get = (k: string) => (typeof d[k] === "string" ? (d[k] as string).trim().slice(0, 3000) : ""), name = get("name");
    if (!name) continue;
    let photo = "";
    if (get("photo")) try { const u = new URL(get("photo"), MEMBERS_PAGE); if (u.origin === "https://ewbcornell.org") photo = u.href; } catch { /* no picture */ }
    const card: Card = { netid: get("email").split("@")[0]!.toLowerCase(), name, subteam: get("subteam"), role: get("role"), major: get("major"), gradYear: get("year").replace(/^class of\s*/i, ""), hometown: get("hometown"), involvements: get("involvements"), experience: get("experience"), interests: get("interests"), linkedin: linkedInUrl(get("linkedin")) ?? "", photo };
    // Officers and leads have two cards. The later one sits with their subteam and lists both roles.
    const key = card.netid || nameKey(name), first = people.get(key);
    people.set(key, first ? Object.fromEntries(Object.entries(card).map(([k, v]) => [k, v || first[k as keyof Card]])) as unknown as Card : card);
  }
  return [...people.values()];
}
/** Null when the page can't be read, so a bad moment for the website never looks like everyone left it. */
export async function websiteCards(): Promise<Card[] | null> {
  try {
    const r = await fetch(MEMBERS_PAGE, { signal: AbortSignal.timeout(5000), cf: { cacheTtl: 300, cacheEverything: true } });
    if (!r.ok) { await r.body?.cancel(); return null; }
    const cards = readCards(await r.text());
    return cards.length ? cards : null;
  } catch { return null; }
}
/** By NetID. By name only where the card has no email. */
export const cardFor = (cards: Card[], who: { netid: string; name: string }) => cards.find((c) => c.netid === who.netid.toLowerCase()) ?? cards.find((c) => !c.netid && nameKey(c.name) === nameKey(who.name)) ?? null;
