import { and, eq, inArray, sql } from "drizzle-orm";
import { identifier, isClosed, mentioned, type StateType } from "../../shared/tickets.ts";
import { type Db, openDb, rawStmt, runAll, type Stmt } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Env } from "../env.ts";
import { newId } from "../lib/crypto.ts";
import { bad, forbidden, notFound, unavailable } from "../lib/http.ts";
import { audit, canRunSubteam, type Ctx } from "./context.ts";

const T = t.tickets, ST = t.ticketStates, TT = t.ticketTeams, L = t.ticketLabels, P = t.ticketProjects, CY = t.ticketCycles;
const API = "https://api.linear.app/graphql";
const PAGE = 25;

/** The key is used for this one request and never stored. */
async function gql<R>(apiKey: string, query: string, variables: Record<string, unknown> = {}): Promise<R> {
  let r: Response;
  try { r = await fetch(API, { method: "POST", headers: { "content-type": "application/json", authorization: apiKey.trim() }, body: JSON.stringify({ query, variables }) }); }
  catch { throw unavailable("Couldn't reach Linear. Try again in a minute."); }
  const j = await r.json().catch(() => null) as { data?: R; errors?: { message: string }[] } | null;
  if (r.status === 401 || r.status === 403) throw forbidden("Linear didn't accept that API key. Make a personal key under Linear's Settings, then Security & access.");
  if (!r.ok || !j?.data) throw bad(`Linear said: ${j?.errors?.[0]?.message ?? `error ${r.status}`}`);
  return j.data;
}

async function cfgFor(c: Ctx, subteamId: string) {
  const [r] = await c.db.select({ cfg: TT }).from(TT).innerJoin(t.subteams, eq(t.subteams.id, TT.subteamId)).where(and(eq(TT.subteamId, subteamId), eq(t.subteams.semesterId, c.semester.id)));
  if (!r || !canRunSubteam(c.user, subteamId)) throw notFound("That subteam's tracker");
  return r.cfg;
}

interface LIssue { id: string; number: number; title: string; description: string | null; priority: number; estimate: number | null; dueDate: string | null; createdAt: string; updatedAt: string; startedAt: string | null; completedAt: string | null; canceledAt: string | null; archivedAt?: string | null; url: string;
  state: { id: string } | null; assignee: { name: string; email: string | null } | null; creator: { name: string } | null; labels: { nodes: { id: string }[] }; parent: { id: string } | null; project: { id: string } | null; cycle: { id: string } | null;
  comments: { nodes: { id: string; body: string; createdAt: string; user: { name: string } | null }[] } }

/**
 * One step of an import. Without a team it lists the Linear teams the key can see. The first page also brings statuses,
 * labels, projects and cycles. The browser calls again with the cursor until there's none, so no request runs long.
 */
export async function importLinear(c: Ctx, subteamId: string, v: { apiKey: string; linearTeamId: string | null; cursor: string | null }) {
  const cfg = await cfgFor(c, subteamId);
  if (!v.linearTeamId) return { teams: (await gql<{ teams: { nodes: { id: string; key: string; name: string }[] } }>(v.apiKey, "query { teams(first: 50) { nodes { id key name } } }")).teams.nodes };
  if (!v.cursor) await importStructure(c, subteamId, v.apiKey, v.linearTeamId);
  const d = await gql<{ team: { issues: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: LIssue[] } } }>(v.apiKey, `query($team: String!, $after: String) { team(id: $team) { issues(first: ${PAGE}, after: $after, orderBy: createdAt) {
    pageInfo { hasNextPage endCursor } nodes { id number title description priority estimate dueDate createdAt updatedAt startedAt completedAt canceledAt url
      state { id } assignee { name email } creator { name } labels { nodes { id } } parent { id } project { id } cycle { id }
      comments(first: 20) { nodes { id body createdAt user { name } } } } } } }`, { team: v.linearTeamId, after: v.cursor });
  const page = d.team.issues;
  await upsertIssues(c.db, subteamId, page.nodes, c.semester.id, c.now);
  const done = !page.pageInfo.hasNextPage;
  if (done) await runAll(c.db, [
    // Parents that never turned up (archived in Linear, say) are dropped rather than left dangling.
    rawStmt(c.db, sql`update tickets set parent_id = null where subteam_id = ${subteamId} and parent_id like 'linear:%'`),
    c.db.update(TT).set({ linearTeamId: v.linearTeamId, updatedAt: c.now }).where(eq(TT.subteamId, subteamId)),
    audit(c, { action: "tickets.import.linear", entityType: "subteam", entityId: subteamId, after: { linearTeamId: v.linearTeamId } }),
  ]);
  return { imported: page.nodes.length, cursor: done ? null : page.pageInfo.endCursor, key: cfg.key };
}

async function importStructure(c: Ctx, subteamId: string, apiKey: string, team: string) {
  const s = await gql<{ team: { states: { nodes: { id: string; name: string; type: string; color: string; position: number }[] }; labels: { nodes: { id: string; name: string; color: string }[] }; cycles: { nodes: { id: string; number: number; name: string | null; startsAt: string; endsAt: string }[] } } }>(apiKey,
    `query($team: String!) { team(id: $team) { states(first: 50) { nodes { id name type color position } } labels(first: 100) { nodes { id name color } } cycles(first: 50) { nodes { id number name startsAt endsAt } } } }`, { team });
  // Projects are asked for on their own, so a change in Linear's project fields can't stop the rest of the import.
  const projects = await gql<{ team: { projects: { nodes: { id: string; name: string; description: string; state: string; startDate: string | null; targetDate: string | null }[] } } }>(apiKey,
    `query($team: String!) { team(id: $team) { projects(first: 50) { nodes { id name description state startDate targetDate } } } }`, { team }).catch(() => ({ team: { projects: { nodes: [] } } }));
  const [states, labels, cycles, projs] = await c.db.batch([c.db.select().from(ST).where(eq(ST.subteamId, subteamId)), c.db.select().from(L).where(eq(L.subteamId, subteamId)), c.db.select().from(CY).where(eq(CY.subteamId, subteamId)), c.db.select().from(P).where(eq(P.subteamId, subteamId))]);
  const types = new Set<StateType>(["triage", "backlog", "unstarted", "started", "completed", "canceled"]), stmts: Stmt[] = [];
  for (const x of [...s.team.states.nodes].sort((a, b) => a.position - b.position)) {
    const type = (types.has(x.type as StateType) ? x.type : "unstarted") as StateType;
    const mine = states.find((y) => y.linearId === x.id) ?? states.find((y) => !y.linearId && y.name.toLowerCase() === x.name.toLowerCase());
    stmts.push(mine ? c.db.update(ST).set({ linearId: x.id, type, color: x.color }).where(eq(ST.id, mine.id)) : c.db.insert(ST).values({ id: newId(c.now), subteamId, name: x.name, type, color: x.color, sort: 100 + Math.round(x.position), linearId: x.id }));
  }
  for (const x of s.team.labels.nodes) {
    const mine = labels.find((y) => y.linearId === x.id) ?? labels.find((y) => y.name.toLowerCase() === x.name.toLowerCase());
    stmts.push(mine ? c.db.update(L).set({ linearId: x.id }).where(eq(L.id, mine.id)) : c.db.insert(L).values({ id: newId(c.now), subteamId, name: x.name, color: x.color, linearId: x.id }));
  }
  const used = new Set(cycles.map((y) => y.number));
  for (const x of s.team.cycles.nodes) {
    const mine = cycles.find((y) => y.linearId === x.id) ?? cycles.find((y) => y.number === x.number && !y.linearId);
    if (mine) { stmts.push(c.db.update(CY).set({ linearId: x.id }).where(eq(CY.id, mine.id))); continue; }
    let n = x.number; while (used.has(n)) n++; used.add(n);
    stmts.push(c.db.insert(CY).values({ id: newId(c.now), subteamId, number: n, name: x.name, startsAt: Date.parse(x.startsAt), endsAt: Date.parse(x.endsAt), linearId: x.id, rolledOverAt: Date.parse(x.endsAt) < c.now ? c.now : null }));
  }
  const status = (st: string) => (["planned", "started", "paused", "completed", "canceled"].includes(st) ? st : "planned") as typeof P.$inferSelect.status;
  for (const x of projects.team.projects.nodes) {
    const mine = projs.find((y) => y.linearId === x.id);
    const row = { name: x.name, description: x.description ?? "", status: status(x.state), startDate: x.startDate, targetDate: x.targetDate, linearId: x.id };
    stmts.push(mine ? c.db.update(P).set(row).where(eq(P.id, mine.id)) : c.db.insert(P).values({ id: newId(c.now), subteamId, ...row, createdAt: c.now }));
  }
  await runAll(c.db, stmts);
}

/** Shared by the import and the webhook. Matches on Linear's id, keeps Linear's number when it's free here. */
async function upsertIssues(db: Db, subteamId: string, list: LIssue[], semesterId: string, now: number) {
  if (!list.length) return;
  const lid = (x: { id: string } | null | undefined) => x?.id ?? "";
  const [states, labels, projects, cycles, existing, people, numbers, [cfg]] = await db.batch([
    db.select({ id: ST.id, linearId: ST.linearId, type: ST.type, sort: ST.sort }).from(ST).where(eq(ST.subteamId, subteamId)),
    db.select({ id: L.id, linearId: L.linearId }).from(L).where(eq(L.subteamId, subteamId)),
    db.select({ id: P.id, linearId: P.linearId }).from(P).where(eq(P.subteamId, subteamId)),
    db.select({ id: CY.id, linearId: CY.linearId }).from(CY).where(eq(CY.subteamId, subteamId)),
    db.select({ id: T.id, linearId: T.linearId, number: T.number }).from(T).where(and(eq(T.subteamId, subteamId), inArray(T.linearId, list.map((x) => x.id)))),
    db.select({ id: t.members.id, email: t.people.loginEmail }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(and(eq(t.members.semesterId, semesterId), eq(t.members.active, true))),
    db.select({ n: T.number }).from(T).where(and(eq(T.subteamId, subteamId), inArray(T.number, list.map((x) => x.number)))),
    db.select().from(TT).where(eq(TT.subteamId, subteamId)),
  ]);
  const fallback = [...states].sort((a, b) => a.sort - b.sort).find((s) => s.type === "backlog") ?? states[0];
  if (!fallback || !cfg) return;
  const taken = new Set(numbers.map((x) => x.n)), byLinear = <X extends { linearId: string | null; id: string }>(l: X[], id: string) => l.find((x) => x.linearId === id)?.id ?? null;
  let next = cfg.nextNumber;
  const stmts: Stmt[] = [];
  for (const x of list) {
    const was = existing.find((e) => e.linearId === x.id);
    const state = states.find((s) => s.linearId === lid(x.state)) ?? fallback;
    const assignee = people.find((p) => !!x.assignee?.email && p.email.toLowerCase() === x.assignee.email.toLowerCase())?.id ?? null;
    const row = {
      title: x.title.slice(0, 500), description: (x.description ?? "").slice(0, 50_000), stateId: state.id, priority: Math.max(0, Math.min(4, x.priority ?? 0)), estimate: x.estimate == null ? null : Math.round(x.estimate),
      dueDate: x.dueDate, assigneeMemberId: assignee, externalAssignee: assignee ? null : x.assignee?.name ?? null, projectId: byLinear(projects, lid(x.project)), cycleId: byLinear(cycles, lid(x.cycle)),
      parentId: x.parent ? `linear:${x.parent.id}` : null, updatedAt: Date.parse(x.updatedAt) || now, startedAt: x.startedAt ? Date.parse(x.startedAt) : null, completedAt: x.completedAt ? Date.parse(x.completedAt) : null, canceledAt: x.canceledAt ? Date.parse(x.canceledAt) : null, linearUrl: x.url,
    };
    let id = was?.id;
    if (id) stmts.push(db.update(T).set(row).where(eq(T.id, id)));
    else {
      id = newId(now);
      let number = x.number;
      if (taken.has(number)) { while (taken.has(next)) next++; number = next; }
      taken.add(number); next = Math.max(next, number + 1);
      stmts.push(db.insert(T).values({ id, subteamId, number, ...row, creatorName: x.creator?.name ?? "Linear", createdAt: Date.parse(x.createdAt) || now, sortOrder: -(Date.parse(x.createdAt) || now) / 1000, linearId: x.id }));
    }
    stmts.push(db.delete(t.ticketLabelLinks).where(eq(t.ticketLabelLinks.ticketId, id)));
    for (const l of x.labels?.nodes ?? []) { const labelId = byLinear(labels, l.id); if (labelId) stmts.push(db.insert(t.ticketLabelLinks).values({ ticketId: id, labelId }).onConflictDoNothing()); }
    for (const m of x.comments?.nodes ?? []) stmts.push(db.insert(t.ticketComments).values({ id: newId(now), ticketId: id, authorName: m.user?.name ?? "Linear", body: m.body.slice(0, 20_000), at: Date.parse(m.createdAt) || now, linearId: m.id }).onConflictDoNothing());
  }
  stmts.push(db.update(TT).set({ nextNumber: sql`max(${TT.nextNumber}, ${next})` }).where(eq(TT.subteamId, subteamId)),
    rawStmt(db, sql`update tickets set parent_id = (select p.id from tickets p where p.subteam_id = tickets.subteam_id and p.linear_id = substr(tickets.parent_id, 8)) where subteam_id = ${subteamId} and parent_id like 'linear:%' and exists (select 1 from tickets p where p.subteam_id = tickets.subteam_id and p.linear_id = substr(tickets.parent_id, 8))`));
  await runAll(db, stmts);
}

/* ---------- Webhooks: no session, so the signature is the only proof ---------- */

const enc = new TextEncoder();
async function hmacHex(secret: string, raw: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(raw)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function same(a: string, b: string) { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; }
async function hookTeam(env: Env, subteamId: string) {
  const db = openDb(env.DB);
  const [r] = await db.select({ cfg: TT, semesterId: t.subteams.semesterId }).from(TT).innerJoin(t.subteams, eq(t.subteams.id, TT.subteamId)).innerJoin(t.semesters, eq(t.semesters.id, t.subteams.semesterId)).where(and(eq(TT.subteamId, subteamId), eq(t.semesters.status, "active")));
  return { db, r };
}

/** Linear signs the raw body with the webhook's secret (Linear-Signature, hex HMAC-SHA256). Issue and comment events keep the portal in step. */
export async function linearHook(env: Env, subteamId: string, raw: string, signature: string, now: number) {
  const { db, r } = await hookTeam(env, subteamId);
  if (!r?.cfg.enabled || !r.cfg.linearWebhookSecret || !same(await hmacHex(r.cfg.linearWebhookSecret, raw), signature.toLowerCase())) throw forbidden("Bad signature.");
  const e = JSON.parse(raw) as { action: string; type: string; webhookTimestamp?: number; data: Record<string, unknown> & { id: string } };
  if (e.webhookTimestamp && Math.abs(now - e.webhookTimestamp) > 5 * 60_000) throw forbidden("That event is too old.");
  const d = e.data;
  if (e.type === "Issue") {
    if (r.cfg.linearTeamId && d.teamId && d.teamId !== r.cfg.linearTeamId) return { ignored: true };
    if (e.action === "remove") { await db.update(T).set({ archivedAt: now, updatedAt: now }).where(and(eq(T.subteamId, subteamId), eq(T.linearId, d.id))); return { ok: true }; }
    const ref = (k: string) => (d[k] && typeof d[k] === "object" ? d[k] as { id: string; name?: string; email?: string } : typeof d[`${k}Id`] === "string" ? { id: d[`${k}Id`] as string } : null);
    const labels = Array.isArray(d.labels) ? (d.labels as { id: string }[]) : Array.isArray(d.labelIds) ? (d.labelIds as string[]).map((id) => ({ id })) : [];
    await upsertIssues(db, subteamId, [{ id: d.id, number: Number(d.number), title: String(d.title ?? ""), description: (d.description as string) ?? null, priority: Number(d.priority ?? 0), estimate: (d.estimate as number) ?? null, dueDate: (d.dueDate as string) ?? null,
      createdAt: String(d.createdAt), updatedAt: String(d.updatedAt ?? d.createdAt), startedAt: (d.startedAt as string) ?? null, completedAt: (d.completedAt as string) ?? null, canceledAt: (d.canceledAt as string) ?? null, url: String(d.url ?? ""),
      state: ref("state"), assignee: ref("assignee") as LIssue["assignee"], creator: null, labels: { nodes: labels }, parent: ref("parent"), project: ref("project"), cycle: ref("cycle"), comments: { nodes: [] } }], r.semesterId, now);
    return { ok: true };
  }
  if (e.type === "Comment" && typeof d.issueId === "string") {
    const [x] = await db.select({ id: T.id }).from(T).where(and(eq(T.subteamId, subteamId), eq(T.linearId, d.issueId)));
    if (!x) return { ignored: true };
    const C = t.ticketComments;
    if (e.action === "remove") await db.delete(C).where(and(eq(C.ticketId, x.id), eq(C.linearId, d.id)));
    else await db.insert(C).values({ id: newId(now), ticketId: x.id, authorName: (d.user as { name?: string } | undefined)?.name ?? "Linear", body: String(d.body ?? "").slice(0, 20_000), at: Date.parse(String(d.createdAt)) || now, linearId: d.id })
      .onConflictDoUpdate({ target: [C.ticketId, C.linearId], set: { body: String(d.body ?? "").slice(0, 20_000), editedAt: now } });
    return { ok: true };
  }
  return { ignored: true };
}

/**
 * GitHub signs with X-Hub-Signature-256. A pull request that names an issue (SWD-12 in its title, description or branch)
 * links to it, moves it to In Review when it opens, and to Done when it merges.
 */
export async function githubHook(env: Env, subteamId: string, raw: string, signature: string, event: string, now: number) {
  const { db, r } = await hookTeam(env, subteamId);
  if (!r?.cfg.enabled || !r.cfg.githubWebhookSecret || !same(`sha256=${await hmacHex(r.cfg.githubWebhookSecret, raw)}`, signature)) throw forbidden("Bad signature.");
  if (event === "ping") return { ok: true };
  if (event !== "pull_request") return { ignored: true };
  const e = JSON.parse(raw) as { action: string; pull_request: { html_url: string; title: string; body: string | null; draft: boolean; merged: boolean; head: { ref: string }; user?: { login: string } } };
  const pr = e.pull_request, nums = mentioned(r.cfg.key, pr.title, pr.body, pr.head.ref);
  if (!nums.length) return { ignored: true };
  const [issues, states] = await db.batch([
    db.select({ id: T.id, number: T.number, stateType: ST.type, startedAt: T.startedAt }).from(T).innerJoin(ST, eq(ST.id, T.stateId)).where(and(eq(T.subteamId, subteamId), inArray(T.number, nums))),
    db.select().from(ST).where(eq(ST.subteamId, subteamId)),
  ]);
  const sorted = [...states].sort((a, b) => a.sort - b.sort), review = sorted.find((s) => s.type === "started" && /review/i.test(s.name)) ?? sorted.find((s) => s.type === "started"), done = sorted.find((s) => s.type === "completed");
  const merged = e.action === "closed" && pr.merged, opened = ["opened", "reopened", "ready_for_review"].includes(e.action) && !pr.draft;
  const prState = merged ? "merged" : e.action === "closed" ? "closed" : pr.draft ? "draft" : "open", who = pr.user?.login ? `GitHub (${pr.user.login})` : "GitHub";
  const stmts: Stmt[] = [];
  for (const i of issues) {
    stmts.push(db.insert(t.ticketLinks).values({ id: newId(now), ticketId: i.id, kind: "github_pr", url: pr.html_url, title: pr.title, state: prState, at: now }).onConflictDoUpdate({ target: [t.ticketLinks.ticketId, t.ticketLinks.url], set: { title: pr.title, state: prState } }));
    const to = merged ? done : opened && !isClosed(i.stateType) ? review : undefined;
    if (to && !(merged && i.stateType === "completed")) stmts.push(db.update(T).set({ stateId: to.id, updatedAt: now, startedAt: i.startedAt ?? now, completedAt: to.type === "completed" ? now : null, canceledAt: null }).where(eq(T.id, i.id)),
      db.insert(t.ticketActivity).values({ id: newId(now), ticketId: i.id, actorName: who, field: "status", fromText: null, toText: to.name, at: now }));
  }
  await runAll(db, stmts);
  return { ok: true, issues: issues.map((i) => identifier(r.cfg.key, i.number)) };
}
