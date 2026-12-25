import { manage, places, yours } from "./nav.ts";
import type { Me } from "./types.ts";
import { chapters, pageOf, type Stop } from "./walkthrough.ts";

/**
 * The walkthrough: short cards, one at a time, each pointing at something on the page. The longer help for each page is in walkthrough.ts.
 * Keep a card to about 25 words. It sits in the bottom third of a phone, and the page has to stay visible above it.
 */
export interface Quiz { ask: string; options: { label: string; reply: string; right?: true }[] }
export interface Card {
  /** The page it belongs to. */
  page: string; title: string; text: string;
  /** What to point at: the words on a button, tab or heading, or `#name` for a `data-guide`. `|` separates second choices. Defaults to the first bold name in the text. */
  find?: string;
  /** They do this one themselves: the card moves on when they reach this page. */
  go?: string; /** The same instruction on a computer, where the menu is always open. */ wide?: string;
  quiz?: Quiz; /** Type the practice code into the real check-in page. Nothing is sent. */ practice?: true;
}
type Bit = Omit<Card, "page" | "title">;

const who = (me: Me) => { const u = me.user; return { u, f: me.flags, own: !!u.memberId && !u.isAdvisor, runs: u.isLead || u.isStaff, decides: u.isBoard || u.isLead || u.execLeadOf.length > 0 }; };
const CARDS: Record<Stop["to"], (me: Me) => (Bit | false)[]> = {
  "/": (me) => { const { u, f, own, decides } = who(me); return [
    own ? { text: "**Due soon** lists what you owe in the next two weeks. Each line opens the page where you do it." } : { text: "Start here each time. **Coming up** shows the next week's meetings." },
    (decides || u.oversees) && { text: "When others need something from you, such as an excuse to decide, it shows up here under **Waiting on you**." },
    own && f.attendance && { text: "When a meeting is on, a blue **Check in** button appears at the top of this page.", find: "Check in|Run attendance" },
    !!u.memberId && { text: "The bell holds your notifications: excuse decisions, feedback and deadlines.", find: "#bell" },
  ]; },
  "/attendance": () => [
    { text: "This is how many absences you have left for each kind of meeting. Go over a limit and you can't pass.", find: "#limits" },
    { text: "", find: "Request an excuse", quiz: { ask: "You have an interview during next Monday's G-Body. What do you press?", options: [
      { label: "Make-up form", reply: "That one is for after you've missed a G-Body. It appears under History. Try the other one." },
      { label: "Request an excuse", right: true, reply: "Right. Choose the meeting and give your reason, at least 24 hours ahead if you can." }] } },
  ],
  "/checkin": () => [
    { text: "At a meeting, point your phone's camera at the code on the big screen and open the link. That's all it takes." },
    { text: "If your camera won't work, type the code here instead. Try it with the practice code above.", practice: true, find: "#code" },
  ],
  "/work": (me) => { const { own } = who(me); return [
    own ? { text: "What your subteam has given you. Open anything under **To do** to tick off its steps and add your work.", find: "To do" } : { text: "Open any piece of work to see who has handed it in." },
    own && { text: "", quiz: { ask: "Your work is finished and your file is attached. Which button sends it to your lead?", options: [
      { label: "Save progress", reply: "That keeps your work, but your lead can't see it yet. Try the other one." },
      { label: "Hand in", right: true, reply: "Right. Your lead's feedback shows up on the same page later." }] } },
  ]; },
  "/tasks": () => [{ text: "Smaller to-dos. Press **Mark done** on subteam tasks. For exec team tasks, tell the person who gave it to you, and they mark it.", find: "Mark done|To do" }],
  "/issues": (me) => [{ text: `Some subteams plan their work on a shared board. If yours does, open its name under **Your subteams**${who(me).runs ? ". Leads turn it on with **Set up**" : ""}.` }],
  "/canvas": (me) => [who(me).own ? { text: "Hand in on Canvas first. Then come back here and press **Mark as done**." } : { text: "What's due on Canvas, and when. Everything still gets handed in there." }],
  "/onboarding/team": (me) => { const { u } = who(me); return u.isNew ? [
    { text: "The project you'll do with other nEWBs. Your group is marked as yours under **Groups**." },
    { text: "Once a week, someone in your group presses **Write this week's update**. Only **Submit** sends it.", find: "Write this week's update|Edit this week's update" },
  ] : [{ text: u.runsOnboarding ? "The project nEWBs do together. Press **See updates** to read a group's progress, or **Edit groups** to change who's in it." : "The project nEWBs do together. Press **See updates** to read a group's progress." }]; },
  "/onboarding/subteam": (me) => { const { u, runs } = who(me); return [u.isNew ? { text: "What you need to get set up. Press **Mark done** as you go. Your lead signs off the items that have no button.", find: "Mark done|Add proof" }
    : { text: `See who's set up under **nEWBs' progress**${runs ? ", and change the list with **Edit checklist**" : ""}.` }]; },
  "/grades": (me) => [{ text: me.flags.member_grades ? "An estimate of where your grade stands. If something could stop you passing, it's listed here. Canvas has the official record." : "Your surveys, and whether each one is done. Canvas has the official record.", find: me.flags.member_grades ? "So far" : "Surveys and feedback" }],
  "/development": () => [{ text: "Press **Write** to answer each reflection before it's due. Notes your leads share with you show up here too." }],

  "/lead/progress": () => [{ text: "Fill this in each week and press **Submit week** by Saturday at 11:59 PM. E-Board reads it to see how to help." }],
  "/lead/tasks": () => [{ text: "For quick to-dos, press **New task** and tick the people it's for. They're notified." }],
  "/lead/gbody": () => [{ text: "Fill in what's new this week, then press **Send to Google Slides**. It makes the whole G-Body deck." }],
  "/lead/present": () => [{ text: "Paste your Google Slides link and present from here, with the live check-in code already on your attendance slide." }],
  "/lead/slides": () => [{ text: "Turns a week of the tracker into a G-Body slide. Choose what to show, then press **Download slide**." }],
  "/lead/attendance": (me) => { const { decides } = who(me); return decides ? [
    { text: "At your meeting, open it here and press **Open check-in**. Then put the code on the big screen.", find: "Now and next" },
    { text: "When someone asks to miss a meeting, it waits under **Excuses**. Approve or deny it, and they're told." },
  ] : [{ text: "When your subteams meet. **Attendance grid** shows who has been coming." }]; },
  "/work?assign=1": () => [{ text: "Press **Assign work** to give out work to your subteam or exec team. It can go to everyone, a group or one person." }],
  "/account": () => [{ text: "Your phone number, major and other details. They carry over each semester, so change them here only when something changes.", find: "Manage account" }],
  "/calendar": () => [{ text: "Put your meetings, due dates and birthdays in Apple or Google Calendar. You add it once, and it updates itself.", find: "Calendar" }],
  "/semester-form": () => [{ text: "Everyone fills this in once a semester. It saves as you go, so you can stop and come back.", find: "Semester form" }],
  "/lead/info": () => [{ text: "See who still has to fill in their details or form, and **Remind** them. Website changes are flagged at the top.", find: "Form links" }],
  "/lead/handover": (me) => [{ text: "Leave notes for whoever has your role next. They stay with the role, so add to them as you go.", find: "Write notes|Edit notes" },
    me.user.isStaff && { text: "When a role changes hands, press **Hand over** and choose the next person. Gaps are listed at the top.", find: "Hand over|Every role" }],
  "/work/plan": (me) => [{ text: `Last week, this week and next, side by side.${who(me).runs ? " **Carry over** gives unfinished work another week." : ""}`, find: "Carry over|This week" }],
  "/lead/review": () => [{ text: "Work waiting for your feedback, oldest first. Press **Open**, then **Review** beside the person's name." }],
  "/lead/members": (me) => [{ text: `A page for each person on your teams.${who(me).runs ? " After a one-on-one, open theirs and add a check-in note." : ""}`, find: "Name" }],
  "/lead/scores": (me) => [{ text: who(me).runs ? "Once a week, press 1 to 5 for each person's effort. It saves right away." : "Weekly effort scores and each person's estimated standing.", find: "Week starting Monday" }],
  "/lead/surveys": () => [{ text: "Press **Record** and tick who finished, so it counts toward their grade." }],

  "/admin/at-risk": () => [{ text: "People at, over or one away from an absence limit. Check it weekly, so their lead can reach out in time." }],
  "/admin/roster": () => [{ text: "Only people on this list can sign in. **Import a CSV** adds many at once, and shows every change before it saves." }],
  "/admin/semester": () => [{ text: "Dates and grading rules. **What's turned on** hides or shows whole sections for everyone, right away." }],
  "/admin/operations": () => [{ text: "Look under **Backups** to check that the last one worked." }],
  "/admin/audit": () => [{ text: "Every change to attendance, excuses, grades and roles, and who made it. Look here first when a record is questioned." }],
};

export type SetName = "basics" | "team" | "admin";
export interface Tour { name: SetName; title: string; about: string; cards: Card[]; minutes: number }

/** The walkthroughs this person can take. Everyone has the basics. The others match the two lists on Manage. */
export function tours(me: Me): Tour[] {
  const titles = new Map(chapters(me).flatMap((c) => c.stops).map((s) => [s.to, s.title]));
  const on = (to: Stop["to"]): Card[] => CARDS[to](me).filter((b): b is Bit => !!b).map((b) => ({ page: pageOf(to), title: titles.get(to) ?? "", ...b }));
  const basics: Card[] = []; let tabbed = false, walked = false;
  for (const p of places(me)) for (const [n, [to, label]] of p.tabs.entries()) {
    const from = basics.at(-1);
    // They open the menu once and use a tab once, themselves. After that the button does it, so it never drags.
    if (from && !n && !walked) { walked = true; basics.push({ page: from.page, title: "Your turn", text: `Press **Menu** at the top, then **${p.label}**.`, wide: `Press **${p.label}** at the top.`, find: `#menu|${p.label}`, go: to }); }
    if (from && n && !tabbed) { tabbed = true; basics.push({ page: from.page, title: "Your turn", text: `${p.label} has more than one page. Press **${label}** to switch.`, find: label, go: to }); }
    basics.push(...on(to));
    if (to === "/attendance") basics.push({ page: to, title: "Your turn", text: "Next is checking in. Press **Check in**.", find: "Check in", go: "/checkin" }, ...on("/checkin"));
  }
  basics.push(...yours(me).tabs.flatMap(([to]) => on(to)));
  basics.push({ page: basics.at(-1)!.page, title: "Getting help", text: "That's the basics. If a page confuses you, press **Help** at the top. It explains the page you're on.", find: "#help" });
  const lists = manage(me).map(([title, items]): [SetName, string, Card[]] => [title === "Admin" ? "admin" : "team", title, [
    { page: "/manage", title: "Manage", text: `These pages are under **Menu**, then **Manage**. This is the ${title} list.`, wide: `These pages are all under **Manage**, at the top. This is the ${title} list.`, find: title }, ...items.flatMap(([to]) => on(to))]]);
  const make = (name: SetName, title: string, about: string, cards: Card[]): Tour => ({ name, title, about, cards, minutes: Math.max(1, Math.round(cards.length / 7)) });
  return [make("basics", "The basics", "Checking in, absences, your work and your grade.", basics),
    ...lists.map(([name, title, cards]) => make(name, title === "Admin" ? "Running the portal" : "Running your team", title === "Admin" ? "The roster, semester settings, backups and the audit log." : "Meetings, giving out work, reviewing it and keeping records.", cards))];
}
