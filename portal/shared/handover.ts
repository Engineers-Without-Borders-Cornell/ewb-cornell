/** The questions a leader answers for whoever has the role next. The answers belong to the role, not to a person or a semester. */
export const HANDOVER = [
  ["does", "What this role does", "What comes up each week, and what only comes up once a semester."],
  ["ongoing", "In progress right now", "What's unfinished, who's waiting on you, and what's due next."],
  ["contacts", "People to know", "Partners, mentors, Cornell offices and vendors, and what each one helps with."],
  ["places", "Where things are", "Links to folders, documents and accounts. Say where a password is kept, but never write one here."],
  ["advice", "Advice for the next person", "What worked, what didn't, and what you'd start earlier."],
] as const;
export type HandoverKey = (typeof HANDOVER)[number][0];
export type RoleKind = "admin" | "eboard" | "subteam" | "exec";

export interface Holder { memberId: string | null; name: string; onRoster: boolean }
export type HandoverNote = Record<HandoverKey, string> & { version: number; updatedBy: string; updatedAt: number };
/** What a subteam reported at the end of an earlier semester. */
export interface PastWeek { semester: string; weekOf: string; did: string; nextActions: string; lookingAhead: string }
export interface LeaderRole { key: string; kind: RoleKind; name: string; scopeId: string; holders: Holder[]; mine: boolean; note: HandoverNote | null; past: PastWeek[] }
export interface Handover { roles: LeaderRole[]; /** Notes for roles that no longer exist. Admins only. */ old: { key: string; name: string; note: HandoverNote }[] }
