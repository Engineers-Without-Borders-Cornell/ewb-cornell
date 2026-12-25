// Creates Spring 2027 (live, empty roster) and Fall 2026 (demo, invented people). Safe for production: every demo person is fake
// and has a login address that can't exist.   npm run seed            npm run seed -- --remote
import { CANVAS_ASSIGNMENTS, REFLECTIONS, reflectionDates } from "../shared/defaults.ts";
import { EXEC_TEAMS, SUBTEAMS, slugify } from "../shared/enums.ts";
import { DEFAULT_SETTINGS } from "../shared/settings.ts";
import { addDays, DAY, demoClock, etDate, etToMs, HOUR, weekOf } from "../shared/time.ts";
import { daysLate } from "../shared/rules.ts";
import { insert, isRemote, run } from "./d1.ts";
import { demoTracker } from "./demo-tracker.ts";

type Row = Record<string, unknown>;
const out: Record<string, Row[]> = {};
const add = (table: string, row: Row) => { (out[table] ??= []).push(row); return row; };
let n = 0;
const id = (p: string) => `seed_${p}_${(++n).toString(36).padStart(4, "0")}`;
let s = 20261026;
const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;
const at = (day: string, time: string) => etToMs(`${day}T${time}`);

function semester(sid: string, name: string, startsOn: string, endsOn: string, status: string, isDemo: boolean) {
  add("semesters", { id: sid, name, startsOn, endsOn, status, isDemo, settings: DEFAULT_SETTINGS });
  const subs = SUBTEAMS.map((x, sort) => add("subteams", { id: id("sub"), semesterId: sid, name: x, slug: slugify(x), sort, active: true }).id as string);
  const execs = EXEC_TEAMS.map((x) => add("exec_teams", { id: id("exec"), semesterId: sid, name: x, slug: slugify(x) }).id as string);
  const dates = reflectionDates(startsOn, endsOn);
  const refl = REFLECTIONS.map((r, i) => add("reflections", { id: id("refl"), semesterId: sid, kind: r.kind, title: r.title, prompts: r.prompts, dueAt: etToMs(dates[i]!) }));
  const canvas = CANVAS_ASSIGNMENTS.map(([x, points], sort) => add("canvas_assignments", { id: id("cv"), semesterId: sid, name: x, points, sort, dueAt: null as number | null, url: null, canvasColumn: null }));
  return { sid, subs, execs, refl, canvas };
}
const meeting = (sid: string, kind: string, title: string, day: string, from: string, to: string, extra: Row = {}) =>
  add("meetings", { id: id("mtg"), semesterId: sid, kind, subteamId: null, execTeamId: null, title, startsAt: at(day, from), endsAt: at(day, to), location: null, slidesUrl: null, breakoutTopic: null, cancelled: false, ...extra });

/* ---------- Spring 2027: live ---------- */
const spring = semester("sem_spring_2027", "Spring 2027", "2027-01-25", "2027-05-11", "active", false);
for (let d = "2027-01-25", i = 1; d <= "2027-05-11"; d = addDays(d, 7)) if (!["2027-02-15", "2027-03-29"].includes(d)) meeting(spring.sid, "gbody", `G-Body ${i++}`, d, "17:00", "18:00");

/* ---------- Fall 2026: demo ---------- */
const fall = semester("sem_fall_2026_demo", "Fall 2026 (demo)", "2026-08-24", "2026-12-07", "archived", true);
const now = demoClock(0), today = etDate(now);
const first = "Amara Bodhi Celia Dario Elif Farid Greta Hiro Imani Jonas Keiko Luca Marisol Nadia Otis Priya Quentin Rosa Soren Tala Umar Vera Wes Ximena Yusuf Zadie Anton Beatriz Cyrus Dalia Emeka Fiona Gabe Hana Idris June Kofi Lena Milo Noor Oscar Paloma Rafi Saoirse Teo Uma Viktor Willa Xander Yara Zane Aditi Bram Chidi Delphine Ezra Freya Gita Hugo Ines Joaquin".split(" ");
const last = "Abara Bellweather Castellane Drummond Eastwick Fairbairn Galloway Hartnell Iverson Juarez Kestrel Lindqvist Marchetti Novak Okonjo Pemberton Quill Rosales Santori Thackeray Underhill Vasquez Whitlock Xiong Yarrow Zielinski".split(" ");
interface P { id: string; sub: number | null; exec: number | null; isNew: boolean; lead: boolean; eboard: boolean; advisor: boolean; name: string; quality: number }
const P: P[] = [];
function person(o: Partial<P> & { title?: string }): P {
  const i = P.length, name = `${first[i]} ${last[(i * 7) % last.length]}`, pid = id("per"), mid = id("mem");
  const p: P = { id: mid, sub: null, exec: null, isNew: false, lead: false, eboard: false, advisor: false, name, quality: 0.72 + rnd() * 0.28, ...o };
  add("people", { id: pid, netid: `demo${String(i + 1).padStart(2, "0")}`, loginEmail: `demo${i + 1}@demo.invalid`, name });
  add("members", { id: mid, semesterId: fall.sid, personId: pid, subteamId: p.sub == null ? null : fall.subs[p.sub], execTeamId: p.exec == null ? null : fall.execs[p.exec], course: p.advisor ? "none" : p.isNew ? "1400" : "3400", credits: p.advisor ? null : p.isNew ? 1 : p.lead || p.eboard ? 3 : 2, title: o.title ?? null, isNew: p.isNew, joinedOn: p.isNew ? "2026-09-14" : "2026-08-24", active: true });
  const role = (r: string, scopeId = "") => add("member_roles", { memberId: mid, role: r, scopeId });
  if (p.advisor) role("advisor"); else role("member");
  if (p.eboard) role("eboard");
  if (p.eboard && p.exec != null) role("exec_lead", fall.execs[p.exec]);
  if (p.lead) role("subteam_lead", fall.subs[p.sub!]);
  P.push(p);
  return p;
}
person({ sub: 0, eboard: true, title: "Secretary" });
person({ sub: 0, exec: 3, eboard: true, title: "Financial Officer" });
person({ sub: 3, exec: 1, eboard: true, title: "External Communications" });
person({ sub: 3, exec: 2, eboard: true, title: "Internal Communications" });
person({ sub: 4, exec: 0, eboard: true, title: "Talent Officer" });
[0, 1, 1, 2, 2, 3, 3, 4, 4].forEach((sub, i) => person({ sub, exec: i % 4, lead: true, title: `${SUBTEAMS[sub]} Lead` }));
for (let i = 0; i < 43; i++) person({ sub: i % 5, exec: i < 24 ? i % 4 : null, isNew: i >= 24 });
person({ advisor: true, title: "Faculty Advisor" });
person({ sub: 1, advisor: true, title: "Senior Student Advisor" });
person({ sub: 2, advisor: true, title: "Senior Student Advisor" });
// Three people with a visible attendance problem, so the at-risk pages have something on them.
const risky = new Map([[P[20]!.id, 0.25], [P[27]!.id, 0.45], [P[33]!.id, 0.5]]);
for (const p of P) if (risky.has(p.id)) p.quality = 0.4;

const active = P.filter((p) => !p.advisor), joined = (p: P, day: string) => (p.isNew ? "2026-09-14" : "2026-08-24") <= day;
const boss = P[0]!.name;
function attend(m: Row, who: P[]) {
  const day = etDate(m.startsAt as number), past = (m.endsAt as number) < now, live = (m.startsAt as number) <= now && !past;
  if (!past && !live) return;
  add("attendance_sessions", { id: id("ses"), meetingId: m.id, openedBy: "seed", openedAt: (m.startsAt as number) - 5 * 60_000, closesAt: m.endsAt, finalizedAt: past ? (m.endsAt as number) + 120_000 : null });
  for (const p of who.filter((x) => joined(x, day))) {
    if (live) { if (p === P[0] || p === P[40] || rnd() > 0.7) continue; }
    const r = rnd(), chance = risky.get(p.id) ?? 0.93, t0 = m.startsAt as number;
    let status = r < chance ? (rnd() < 0.06 ? "late" : "present") : "absent";
    if (status === "absent" && past && rnd() < 0.45) {
      const ap = rnd() < 0.8, cat = pick(["illness", "interview", "family", "other"]);
      add("excuses", { id: id("exc"), meetingId: m.id, memberId: p.id, category: cat, details: { illness: "I have a fever and don't want to get anyone sick.", interview: "Final-round interview, and the company couldn't move it.", family: "I need to travel home for a family matter.", other: "My lab section was rescheduled to the same time." }[cat], submittedAt: t0 - (rnd() < 0.8 ? 30 : 3) * HOUR, lateNotice: false, status: ap ? "approved" : "denied", decidedBy: "seed", decidedAt: t0 - 2 * HOUR, decisionNote: ap ? null : "Please plan around this next time." });
      if (ap) status = "excused";
    }
    if (live && status === "absent") continue;
    const arrived = status === "late" ? t0 + 21 * 60_000 : t0 - 4 * 60_000 + Math.floor(rnd() * 12) * 60_000;
    add("attendance_records", { id: id("att"), meetingId: m.id, memberId: p.id, status, source: ["present", "late"].includes(status) ? (rnd() < 0.9 ? "qr" : "code") : "system", at: live ? Math.min(arrived, now) : arrived, deviceHash: `seed-${p.id}`, geofencePass: null, flagged: false, flagReason: null, note: null });
    if (past && status === "absent" && m.kind === "gbody" && rnd() < 0.5) {
      const due = etToMs(`${addDays(day, 1)}T18:00`), recent = day >= addDays(today, -8);
      add("makeup_forms", { id: id("mk"), meetingId: m.id, memberId: p.id, reason: "I had a prelim review session I couldn't miss.", breakoutResponse: "Our stormwater breakout: I'd start by asking the garden's volunteers where water pools after heavy rain, then size the rain garden from that.", questions: "When are travel forms due?", dueAt: due, submittedAt: due - 5 * HOUR, decision: recent ? "pending" : "not_restored", decidedBy: null, decidedAt: null, decisionNote: null });
    }
  }
}
const topics = ["Meet your subteam", "What makes a project sustainable?", "Community partnerships", "Budgeting for travel", "Design review practice", "Reading a site plan", "Stormwater in community gardens", "Fundraising pitch workshop", "Working across cultures", "Risk and safety", "Giving Day planning", "Presentation skills", "Semester wrap-up"];
let g = 0;
for (let d = "2026-08-31"; d <= "2026-12-07"; d = addDays(d, 7)) {
  if (["2026-09-07", "2026-10-12"].includes(d)) continue;
  const topic = topics[g % topics.length]!;
  attend(meeting(fall.sid, "gbody", `G-Body ${++g}`, d, "17:00", "18:00", { location: "Upson 106 (demo)", breakoutTopic: topic, slidesUrl: "https://docs.google.com/presentation/" }), active);
}
fall.subs.forEach((sub, i) => { for (let w = "2026-08-31"; w <= "2026-12-07"; w = addDays(w, 7)) { if (w === "2026-10-12") continue; const d = addDays(w, [1, 2, 3, 2, 3][i]!); attend(meeting(fall.sid, "subteam", `${SUBTEAMS[i]} weekly`, d, "18:00", "19:30", { subteamId: sub, location: "ELL (demo)" }), active.filter((p) => p.sub === i)); } });
for (let d = "2026-09-04"; d <= "2026-12-04"; d = addDays(d, 14)) attend(meeting(fall.sid, "lead", "Subteam lead meeting", d, "16:00", "17:00"), active.filter((p) => p.lead));
fall.execs.forEach((ex, i) => { for (let d = addDays("2026-09-10", 0); d <= "2026-12-03"; d = addDays(d, 14)) attend(meeting(fall.sid, "exec", `${EXEC_TEAMS[i]} team`, d, "19:00", "19:45", { execTeamId: ex }), active.filter((p) => p.exec === i)); });
// Upcoming excuse requests, waiting for a decision.
const next = out.meetings!.filter((m) => m.semesterId === fall.sid && (m.startsAt as number) > now);
for (const [p, kind] of [[P[16]!, "gbody"], [P[22]!, "gbody"], [P[25]!, "subteam"], [P[9]!, "subteam"], [P[5]!, "subteam"]] as const) {
  const m = next.find((x) => x.kind === kind && (kind === "gbody" || x.subteamId === fall.subs[p.sub!]))!;
  add("excuses", { id: id("exc"), meetingId: m.id, memberId: p.id, category: "interview", details: "On-site interview that week. The recruiter confirmed it can't be moved.", submittedAt: now - 3 * HOUR, lateNotice: false, status: "pending", decidedBy: null, decidedAt: null, decisionNote: null });
}
// One shared phone in the live session.
const liveMeeting = out.meetings!.find((m) => m.kind === "gbody" && m.semesterId === fall.sid && etDate(m.startsAt as number) === today)!;
out.attendance_records!.filter((r) => r.meetingId === liveMeeting.id).slice(6, 8).forEach((r) => { r.deviceHash = "seed-shared"; r.flagged = true; r.flagReason = "Same device used for two people"; });

/* Deliverables */
const work = ["Update the pipe layout drawing", "Write up this week's calculations", "Draft the sponsor email", "Fix the login screen bug", "Label 200 crop images"];
fall.subs.forEach((sub, i) => {
  for (let w = "2026-09-14", k = 1; w <= "2026-11-30"; w = addDays(w, 7), k++) {
    if (w === "2026-10-12") continue;
    const major = k === 5, due = at(addDays(w, 6), "23:59");
    const d = add("deliverables", { id: id("del"), semesterId: fall.sid, subteamId: sub, title: major ? "Mid-semester deliverable" : `Week ${k}: ${work[i]}`, description: major ? "The full package for design review. Upload the final files; a link alone isn't enough." : "Share what you finished this week, even if it's rough.", kind: major ? "midterm" : "weekly", weekOf: w, dueAt: due, points: major ? 25 : 5, isMajor: major, uploadRequired: false, published: w <= addDays(weekOf(today), 7) });
    if (w > weekOf(today)) continue;
    for (const p of active.filter((x) => x.sub === i)) {
      const thisWeek = w === weekOf(today);
      if (!joined(p, w) || rnd() > (thisWeek ? 0.35 : p.quality + 0.05)) continue;
      const when = thisWeek ? now - Math.floor(rnd() * 20) * HOUR / 10 : due - (rnd() * 3 - (rnd() < 0.12 ? 3 : 0)) * DAY, reviewed = !thisWeek && (w < addDays(weekOf(today), -7) || rnd() < 0.4), pts = major ? 25 : 5;
      const sid = id("sbm"), sent = Math.floor(Math.min(when, now));
      add("submissions", { id: sid, deliverableId: d.id, memberId: p.id, notes: pick(["Finished the section we talked about. The open question is the slope at the north end.", "Draft is ready for comments.", "Done. I also cleaned up last week's file names.", "About 80% there; the last part depends on the survey data."]), status: reviewed ? "reviewed" : "submitted", submittedAt: sent, daysLate: daysLate(sent, due), lateOverride: null, overrideNote: null, score: reviewed ? Math.round(pts * (0.8 + p.quality * 0.2) * 2) / 2 : null, feedback: reviewed ? pick(["Clear and complete. Nice work.", "Good progress. Add units to the table next time.", "Strong write-up. Can you present this on Monday?"]) : null, reviewedBy: reviewed ? "Subteam lead" : null, reviewedAt: reviewed ? due + DAY : null, presentOrder: null });
      if (rnd() < 0.5) add("attachments", { id: id("atc"), entityType: "submission", entityId: sid, kind: i === 3 ? "github" : "link", fileId: null, url: i === 3 ? "https://github.com/Engineers-Without-Borders-Cornell" : "https://www.ewbcornell.org/projects/", driveFileId: null, label: i === 3 ? "Pull request" : "Reference", sort: 0 });
    }
  }
});

/* Scores, evaluations, surveys, reflections, talks, notes, tasks */
for (const p of active) {
  for (let w = "2026-09-07"; w < weekOf(today); w = addDays(w, 7)) if (joined(p, w) && w !== "2026-10-12" && rnd() < 0.95) add("weekly_scores", { id: id("wk"), memberId: p.id, weekOf: w, score: Math.max(1, Math.min(5, Math.round(2.4 + p.quality * 2 + rnd() * 1.1))), note: null, scoredBy: "Subteam lead", at: at(addDays(w, 5), "12:00") });
  for (const [i, r] of fall.refl.entries()) if (i === 0 && !p.isNew && rnd() < p.quality + 0.1) add("reflection_responses", { id: id("rr"), reflectionId: r.id, memberId: p.id, answers: ["Get comfortable with hydraulic modeling.", "Weekly drawings, and helping new members settle in.", "A short walkthrough of the software would help."], submittedAt: (r.dueAt as number) - DAY });
  if (rnd() < 0.4) add("presentations", { id: id("pr"), memberId: p.id, title: pick(["Design review slides", "Soil testing workshop", "Sponsor pitch", "Git basics workshop"]), kind: pick(["presentation", "workshop"]), givenOn: "2026-10-05", score: pick([4, 4.5, 5]), loggedBy: "Subteam lead" });
  if (p.exec != null && !p.eboard) ["Table at the activities fair", "Draft two outreach posts", "Plan the November social"].forEach((title, i) => { const due = at(["2026-09-25", "2026-10-16", "2026-11-06"][i]!, "23:59"), done = i < 2 && rnd() < p.quality + 0.1; add("exec_tasks", { id: id("tsk"), execTeamId: fall.execs[p.exec!], memberId: p.id, title, dueAt: due, completedAt: done ? due - DAY : null, completedBy: done ? boss : null }); });
}
for (const p of active.filter((x) => !x.lead).slice(5, 14)) add("checkin_notes", { id: id("nt"), memberId: p.id, authorPersonId: "seed", authorName: "Subteam lead", body: "Doing well and wants more design work. Agreed to pair on the next drawing set.", metOn: "2026-10-14", sharedAt: rnd() < 0.4 ? now - 10 * DAY : null });
["Beginning of semester survey", "Mid-semester feedback form", "End of semester survey"].forEach((title, i) => {
  const due = at(["2026-09-18", "2026-10-23", "2026-12-04"][i]!, "23:59"), sv = add("surveys", { id: id("sv"), semesterId: fall.sid, title, url: "https://forms.gle/", dueAt: due });
  if (i < 2) for (const p of active) if (rnd() < p.quality + 0.05) add("survey_statuses", { surveyId: sv.id, memberId: p.id, completedAt: due + (rnd() < 0.1 ? DAY : -DAY), recordedBy: boss });
});

const MAJORS = ["Civil Engineering", "Mechanical Engineering", "Computer Science", "Environmental Engineering", "Biological Engineering"], TOWNS = ["Ithaca, NY", "Austin, TX", "Seattle, WA", "Nairobi, Kenya"];
/* Account details and beginning-of-semester forms. A few people haven't started, so the first sign-in can be tried, and a few answers differ from the roster. */
for (const [i, p] of active.entries()) {
  if (p.isNew && i % 6 === 0) continue;
  add("profiles", { personId: out.members!.find((m) => m.id === p.id)!.personId, cornellId: String(5000000 + i * 137), phone: `(607) 555-01${String(i).padStart(2, "0")}`, otherContact: i % 7 ? "" : "Slack is quickest", major: MAJORS[i % 5], gradYear: String(2027 + (p.isNew ? 3 : i % 3)), birthday: i % 3 ? `200${5 + (i % 3)}-0${1 + (i % 9)}-1${i % 10}` : "", updatedAt: at("2026-09-02", "18:00") });
  if (i % 5 === 3) continue;
  const enrollment = p.isNew ? (i % 9 ? "1400" : "ineligible") : i % 11 ? "3400" : "volunteer", credits = enrollment === "3400" ? (p.lead || p.eboard ? 3 : 2) : null;
  const site = p.isNew ? null : { subteam: SUBTEAMS[p.sub!], role: p.lead ? "Subteam Lead" : "Member", major: MAJORS[i % 5], gradYear: String(2027 + (i % 3)), hometown: i % 9 === 1 ? "Boston, MA" : TOWNS[i % 4], involvements: "Concert Band\nIntramural soccer", experience: i % 7 === 2 ? "" : i % 2 ? "Example Engineering, Summer Intern" : "", interests: "Hiking, cooking and photography", linkedin: "", photo: "/favicon.png" };
  add("semester_forms", { posted: site, memberId: p.id, submittedAt: at("2026-09-04", "20:00") + i * HOUR, updatedAt: at("2026-09-04", "20:00") + i * HOUR, answers: { enrollment, enrolled: credits ? (i % 13 ? "yes" : "soon") : "", credits, subteam: SUBTEAMS[p.sub!], role: p.lead ? "Subteam Lead" : "Member", hometown: TOWNS[i % 4], involvements: "Concert Band\nIntramural soccer", experience: i % 2 ? "Example Engineering, Summer Intern" : "NA", interests: "Hiking, cooking and photography", linkedin: "", linkedinSoon: true, website: p.isNew ? "" : i % 9 === 1 || i % 7 === 2 ? "edit" : "same", headshot: p.isNew, keepPhoto: !p.isNew, goals: "Work on a real design, and get better at presenting it.", worked: p.isNew ? "NA" : "Pairing with a returning member on drawings.", different: "More site visits and time with sponsors.", resume: i % 3 ? "yes" : "soon", safety: true, social: i % 4 ? "" : "A picnic at Taughannock Falls" } });
}

/* Project tracker */
for (const [table, rows] of Object.entries(demoTracker(fall.subs))) out[table] = rows;

/* Canvas */
const dues = ["2026-12-07", "2026-12-04", "2026-09-11", "2026-10-19", "2026-12-07", "2026-09-18", "2026-10-25", "2026-10-30", "2026-12-07", "2026-12-07", "2026-12-04"];
fall.canvas.forEach((a, i) => { a.dueAt = at(dues[i]!, "23:59"); if ((a.dueAt as number) < now) for (const p of active) if (!p.isNew && rnd() < p.quality) add("canvas_statuses", { assignmentId: a.id, memberId: p.id, selfReportedAt: (a.dueAt as number) - DAY, confirmedAt: rnd() < 0.6 ? (a.dueAt as number) + 2 * DAY : null, score: null, importId: null }); });

/* Onboarding: the dam case study, dated to this demo semester */
const proj = add("onboarding_projects", { id: id("onb"), semesterId: fall.sid, title: "Dam design case study", brief: "Welcome to Cornellio, a town of 8,192 people whose flood risk is rising. Work with your group to assess the site, design a dam, fund it, and plan the trip to build it.", published: true });
([["Project acquisition and assessment trip", "2026-10-12", "Describe the problem, the area and the community. What do you need to measure on site?"], ["Design", "2026-10-26", "Design the dam. Domestic and International lead the structure; Software and Digital Agriculture take on fish passage and monitoring."], ["Fundraising", "2026-11-02", "Build a budget and a sponsor pitch."], ["Implementation trip", "2026-11-09", "Plan the build: schedule, team, risks, and how the town maintains the dam afterward."]] as const)
  .forEach(([title, day, brief], sort) => { const ph = add("onboarding_phases", { id: id("ph"), projectId: proj.id, title, brief, dueAt: at(day, "23:59"), sort }); if (sort < 2) add("attachments", { id: id("atc"), entityType: "phase", entityId: ph.id, kind: "link", fileId: null, url: sort ? "https://www.weather.gov/bgm/hydrologyFlashFloodClimo" : "https://www.maapprogram.org/infrastructure-threat/dams/", driveFileId: null, label: sort ? "Flash flood climatology" : "Satellite images of dam sites", sort: 0 }); });
const newbies = P.filter((p) => p.isNew), groups = [0, 1, 2, 3].map((i) => add("onboarding_groups", { id: id("grp"), projectId: proj.id, name: `Group ${i + 1}`, presentationAt: at("2026-11-16", `17:${i}0`), presentOrder: i }));
[...newbies].sort((a, b) => a.sub! - b.sub!).forEach((p, i) => add("onboarding_group_members", { projectId: proj.id, memberId: p.id, groupId: groups[i % 4]!.id }));
for (const gr of groups) for (const w of ["2026-10-12", "2026-10-19"]) {
  const u = add("group_updates", { id: id("gu"), groupId: gr.id, weekOf: w, progress: "We mapped the flood-prone blocks and compared two dam sites. The upstream site needs less concrete but displaces more people.", nextSteps: "Estimate storage volume and runoff, then pick a site.", blockers: "We need rainfall data for the last ten years.", contributions: "Two of us did the site comparison, two worked on fish passage, and one built the slides.", dueAt: at(addDays(w, 6), "23:59"), submittedAt: at(addDays(w, 5), "20:00"), updatedBy: newbies[0]!.name, updatedAt: at(addDays(w, 5), "20:00"), version: 1 });
  if (w === "2026-10-12") add("comments", { id: id("cm"), entityType: "group_update", entityId: u.id, authorPersonId: "seed", authorName: boss, body: "Good comparison. Who lives near the upstream site, and what would they say?", at: at(addDays(w, 7), "12:00") });
}
fall.subs.forEach((sub, i) => (([["Join the subteam Slack channel", "done"], [["Read the sponsorship package", "Open the last site report", "Install AutoCAD and open a sample drawing", "Open your first pull request", "Run the image labeling tool"][i]!, "proof"], ["Safety training", "proof"], ["Shadow a returning member for a week", "signoff"]]) as [string, string][]).forEach(([title, kind], sort) => {
  const it = add("checklist_items", { id: id("ci"), subteamId: sub, title, description: "", kind, dueAt: at("2026-10-30", "23:59"), sort, active: true });
  for (const p of newbies.filter((x) => x.sub === i)) if (rnd() < 0.75 - sort * 0.18) add("checklist_progress", { id: id("cp"), itemId: it.id, memberId: p.id, status: "complete", proofText: kind === "proof" ? "Done, see my note in Slack." : null, updatedAt: now - 5 * DAY, signedOffBy: kind === "signoff" ? "Subteam lead" : null });
}));
add("notifications", { id: id("ntf"), memberId: P[40]!.id, kind: "deliverable", title: "New deliverable for this week", link: "/work", dedupeKey: "seed1", readAt: null, at: now - 4 * HOUR });
add("notifications", { id: id("ntf"), memberId: P[0]!.id, kind: "digest", title: "Weekly digest: see who is at risk on attendance", link: "/admin/at-risk", dedupeKey: "seed2", readAt: null, at: now - 8 * HOUR });

/* Who sees what: the Secretary is a portal admin in the demo, one E-Board member is on two subteams, and everyone has a few subteam tasks. */
add("admin_grants", { personId: out.members!.find((m) => m.id === P[0]!.id)!.personId, grantedBy: "seed", at: 0 });
for (const [p, sub] of [[P[2]!, 4], [P[16]!, 0]] as const) add("member_subteams", { memberId: p.id, subteamId: fall.subs[sub] });
for (const p of active) ["Bring your laptop charger and notes to the next meeting", "Read through last week's slides", work[p.sub!]!].forEach((title, i) => {
  const due = at(["2026-10-19", "2026-10-23", "2026-10-30"][i]!, "23:59"), done = i < 2 && rnd() < p.quality;
  add("subteam_tasks", { id: id("stk"), subteamId: fall.subs[p.sub!], memberId: p.id, title, details: i === 2 ? "Share what you have with the subteam before you call it finished." : null, dueAt: due, completedAt: done ? due - DAY : null, completedBy: done ? p.name : null, assignedBy: "Subteam lead", assignerPersonId: null });
});

if (!isRemote) { add("people", { id: "seed_local_admin", netid: "local0", loginEmail: "local0@demo.invalid", name: "Local Admin" }); add("admin_grants", { personId: "seed_local_admin", grantedBy: "seed", at: 0 }); }

const order = ["semesters", "people", "subteams", "exec_teams", "members", "member_roles", "admin_grants"];
const tables = [...order, ...Object.keys(out).filter((x) => !order.includes(x))].filter((x) => out[x]);
run(tables.map((x) => insert(x, out[x]!)).join("\n"));
console.log(`Seeded ${isRemote ? "the live" : "the local"} database: Spring 2027 (active, empty roster) and Fall 2026 demo with ${P.length} invented people, ${out.meetings!.length} meetings and ${out.attendance_records!.length} attendance records.`);
