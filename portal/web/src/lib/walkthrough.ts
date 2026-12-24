import { manage, type Path, places } from "./nav.ts";
import type { Me } from "./types.ts";

/** One page of the walkthrough. `**Like this**` marks the name of a button, tab or heading on that page. */
export interface Stop { to: Path | "/checkin"; title: string; why: string; steps: string[] }
export interface Chapter { title: string; stops: Stop[] }
interface Words { why: string; steps: (string | false)[] }

const list = (x: string[]) => new Intl.ListFormat("en-US").format(x);
const times = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** The same questions the pages ask before showing a button. */
const can = (me: Me) => {
  const u = me.user, own = !!u.memberId && !u.isAdvisor, runs = u.isLead || u.isStaff;
  return { u, f: me.flags, own, runs, reads: u.oversees, admin: u.isStaff, board: u.isBoard, decides: u.isBoard || u.isLead || u.execLeadOf.length > 0, rules: me.semester.settings };
};

const WORDS: Record<Stop["to"], (me: Me) => Words> = {
  /* ---------- Everyone ---------- */
  "/": (me) => { const { u, f, own, decides, reads } = can(me); return {
    why: "Start here each time. It shows what needs you now.",
    steps: [
      own && "Read **Due soon** first. It lists what you owe in the next two weeks, and each line opens the page where you do it.",
      own && f.attendance && `When a meeting is on, a blue bar appears at the top with a **Check in** button.${decides ? " If you run that meeting, it says **Run attendance** instead." : ""}`,
      (decides || reads) && "**Waiting on you** counts what others need from you, such as excuses to decide and work to review. It only appears when there's something to do.",
      f.attendance && "**Coming up** shows the next week's meetings, with times and places.",
      !!u.memberId && "The bell at the top holds your notifications: decisions, feedback, new work and deadlines.",
      "Your initials at the top right open your account, where you can sign out or come back to this walkthrough. On a phone, press **Menu**, then **Account**.",
      u.canDemo && "Your account also has demo mode, which shows the portal as anyone in an invented semester. Nothing you do there touches real members.",
    ] }; },
  "/checkin": (me) => { const { f, rules: { attendance: a } } = can(me); return {
    why: "You check in to every meeting yourself, on your phone.",
    steps: [
      "Point your phone's camera at the code on the screen and open the link.",
      "Camera not working? Open this page and type the six characters shown beside the code. They change every 20 seconds.",
      `Check-in opens ${times(a.opensBeforeMin, "minute")} before the meeting. After the first ${times(a.lateAfterMin, "minute")} you're marked late, but you can still check in until it ends.`,
      f.geofence && "Allow your location when the browser asks. The portal records whether you're near the meeting, never where you are.",
      "If it won't work, tell whoever is running the meeting before you leave. They can mark you by hand.",
    ] }; },
  // E-Board run their subteams like leads do, but only someone with the lead role is held to the lead meeting rules, and these details don't say which E-Board members have it.
  "/attendance": (me) => { const { u, board, rules: { attendance: a } } = can(me), l = a.limits, lead = u.isLead && !board; return {
    why: "How many absences you have left, and what to do about one.",
    steps: [
      `This semester you can miss ${list([times(l.gbody, "G-Body"), times(l.subteam, "subteam meeting"), ...(lead ? [times(l.lead, "lead meeting")] : []), ...(u.execTeamId ? [times(l.exec, "exec team meeting")] : [])])}. Going over a limit means you can't pass.`,
      board && u.isLead && "If you also lead a subteam, your lead meetings have a limit too. It's in the list at the top of the page.",
      "Only unexcused absences count toward that. Being late counts as attending.",
      lead && a.leadsLosePointsWhenLate && "As a lead, being late to your own subteam's meeting costs you that meeting's points.",
      "Can't make it? Press **Request an excuse**, choose the meeting and give your reason. The syllabus asks for 24 hours' notice, and anything later is marked as short notice.",
      "Missed a G-Body? A **Make-up form** button appears beside it under **History**. It's due the next day, and E-Board decides whether the absence still counts.",
    ] }; },
  "/work": (me) => { const { u, own, reads, runs } = can(me); return {
    why: own ? "What you owe your subteam, week by week." : "What your subteams have been asked to do, and who has handed it in.",
    steps: [
      own && "Open anything under **To do**. Tick its steps as you finish them. Those save on their own.",
      own && "Add a note, files or links, then press **Hand in**. **Save progress** keeps your work but doesn't hand it in.",
      own && "Files can be up to 100 MB. For anything bigger, paste a Google Drive link and set its sharing to **Anyone at Cornell with the link**.",
      own && "On group work, one person hands in for everyone.",
      own && "Your score and feedback appear on the same page once it's been reviewed.",
      own && reads && "Switch to **All I oversee** to see everything your subteam has been assigned.",
      reads && `Open any piece of work to see who has handed it in${runs ? ", review it, or press **Carry over** to give unfinished work another week" : ". You can read it, but leads do the scoring"}.`,
      reads && "**Meeting mode** at the bottom shows that week's work full screen. Move with the arrow keys.",
      !u.memberId && !reads && "Nothing is assigned to you, because you aren't on this semester's roster.",
    ] }; },
  "/tasks": () => ({
    why: "Smaller to-dos people have given you, apart from your deliverables.",
    steps: [
      "Each task shows which team it's from, who gave it to you and when it's due.",
      "For a subteam task, press **Mark done** when you finish.",
      "Exec team tasks count toward participation, so you can't mark your own done. Tell the person who assigned it when you finish.",
    ] }),
  "/issues": (me) => { const { u, own, runs } = can(me), work = own || u.isStaff; return {
    why: "A shared board of who is working on what, for subteams that use one.",
    steps: [
      runs ? "Open your subteam's name to see its board. If the tracker isn't on yet, press **Set up** beside the name and pick a short key, such as SWD." : "Open your subteam's name to see its board. If it isn't listed, its leads haven't turned the tracker on.",
      own && "**Assigned to you** lists your open issues from every subteam.",
      work && !runs && "Press **New issue** to report or suggest something. It goes to **Triage**, where someone sorts it.",
      runs && "Check **Triage** often. New issues from members wait there until you give them a status.",
      work && "Open an issue to change its status, comment, or attach files.",
      work && "**Cycles** are weekly sprints. If your subteam grades them, open the current one and press **Submit cycle** before it ends.",
      runs && "Under **Settings** you can edit statuses, import from Linear, link GitHub, and have cycles replace weekly deliverables.",
      "Press Ctrl K (or ⌘K) to search.",
      work && "In a list, press ? for every shortcut.",
    ] }; },
  "/canvas": (me) => { const { own, reads, admin } = can(me); return {
    why: "A checklist of what's on Canvas. You still hand everything in there.",
    steps: [
      own && "Submit the assignment on Canvas first.",
      own && "Come back and press **Mark as done**. A screenshot of the confirmation is optional.",
      own && "It changes to **Confirmed** after the Canvas gradebook is next uploaded here.",
      reads && "The **Not finished** column counts who still has each one to do. Press the number to see names.",
      admin && "Use **Add an assignment** with the exact name from Canvas, so uploads match it.",
      admin && "**Upload a Canvas export** confirms everyone's scores at once. **Attendance for Canvas** makes a file to import back into Canvas.",
      !own && !reads && !admin && "Each line links to the assignment and shows when it's due.",
    ] }; },
  "/onboarding/team": (me) => { const { u } = can(me); return {
    why: u.isNew ? "The project you'll do with other nEWBs from every subteam." : "The project nEWBs from every subteam do together.",
    steps: [
      "Read the brief, then find the phase marked **Current** to see what's due next.",
      u.isNew && "Find your group under **Groups**. It's marked as yours, with everyone in it.",
      u.isNew && "Once a week, press **Write this week's update**. Anyone in the group can write or edit it until the deadline. **Save draft** doesn't send it, and **Submit** does.",
      u.runsOnboarding && "**New project** sets the brief and its phases. nEWBs can't see it until you tick **Visible to members**.",
      u.runsOnboarding && "Under **Edit groups**, press **Balance for me** to spread each subteam's nEWBs evenly, then adjust and save.",
      (u.runsOnboarding || u.isAdvisor) && `Press **See updates** on a group to read its weekly progress${u.runsOnboarding ? " and leave comments" : ""}.`,
      (u.runsOnboarding || u.isAdvisor) && "**Present** opens the groups' work full screen for a meeting.",
    ] }; },
  "/onboarding/subteam": (me) => { const { u, runs } = can(me); return {
    why: u.isNew ? "What you need to get set up on your subteam." : "What each subteam's nEWBs need to get set up.",
    steps: [
      u.isNew && "For most items, press **Mark done** yourself.",
      u.isNew && "Some need **Add proof**: a note, a file or a link.",
      u.isNew && "The rest are signed off by your lead, so ask them once you've done it.",
      runs && "Press **Edit checklist** to add items. Each one can be ticked by the nEWB, need proof, or need your sign-off.",
      runs && "Under **nEWBs' progress**, use **Sign off** and **See proof** to check each person.",
      !u.isNew && !runs && "**nEWBs' progress** shows who has finished what. Leads do the signing off.",
    ] }; },
  "/grades": (me) => { const { f, rules: { grading: g } } = can(me); return {
    why: "An estimate of where your grade stands.",
    steps: [
      f.member_grades && `The percentage covers only what's been graded so far. Passing needs ${g.passPercent}%.`,
      f.member_grades && "If something could stop you passing, it's listed under **What's in the way**.",
      f.member_grades && `The table shows your points in each category.${g.effort.requireFive ? ` For weekly effort, full credit takes an average of ${g.effort.fullAverage} with at least one 5.` : ""}`,
      !f.member_grades && "Computed grades are turned off for now, so this page shows only your surveys.",
      `Open each survey from **Surveys and feedback**. Your leads record who's done, and finishing up to ${g.surveyLateHours} hours late earns part credit.`,
      "Canvas has the official record. If the two disagree, ask your lead.",
    ] }; },
  "/development": () => ({
    why: "Your reflections, talks and check-ins with your leads.",
    steps: [
      "Press **Write** beside each reflection before it's due. Your leads, E-Board and advisors can read it. Other members can't.",
      "**Presentations and workshops** lists the ones your leads have logged. Everyone is expected to present at least once.",
      "**Check-in notes** shows what your leads have shared with you after a check-in.",
    ] }),

  /* ---------- Leads, E-Board, exec leads and advisors ---------- */
  "/lead/progress": (me) => { const { f, admin } = can(me); return {
    why: "A short weekly record of your subteam's project. E-Board reads it to see how to help.",
    steps: [
      "Press **Add project details** once. The name, partners and goal stay all semester.",
      "Each week, fill in what happened and press **Submit week** by Saturday at 11:59 PM. **Save draft** keeps it without sending it.",
      f.tickets && "If your subteam uses the issue tracker, **Draft from issues** fills the empty sections for you to edit.",
      "**Make a slide** turns the week into your G-Body slide.",
      admin && "**This week** shows which subteams have sent theirs.",
    ] }; },
  "/lead/tasks": (me) => { const { u, runs, board } = can(me); return {
    why: "Quick to-dos that don't need handing in or grading. For those, use Assign work.",
    steps: [
      `Choose a team, then press **New task**. ${runs && u.execAssign.length ? `You can give tasks to your subteam and to ${board ? "any exec team" : "your exec team"}` : runs ? "You can give tasks to your subteam" : `You can give tasks to ${board ? "any exec team" : "your exec team"}`}.`,
      "Tick the people it's for. They're notified, and it appears under their Tasks.",
      "Open a task in the list to see who has finished.",
      u.execAssign.length > 0 && "Exec team tasks count toward participation. Whoever assigned one, or that team's lead, has to press **Mark done**.",
    ] }; },
  "/lead/slides": () => ({
    why: "Turns a project tracker entry into an editable PowerPoint slide for G-Body.",
    steps: [
      "Pick the week. It starts on the latest one you've written.",
      "Tick the sections you want and shorten the words. Changes here don't touch the tracker.",
      "Choose the layout and color, or use your own PowerPoint file as the template.",
      "**What was difficult** starts off, because everyone at G-Body will see the slide.",
      "Press **Download slide** and add it to the G-Body deck.",
    ] }),
  "/lead/attendance": (me) => { const { u, f, runs, board, admin, decides } = can(me); return {
    why: decides ? "Schedule meetings, run check-in and decide excuses." : "See when your subteams meet and who has been coming.",
    steps: [
      decides && `Press **Add meetings** to schedule one, or tick **Repeat this meeting** for the whole semester. You can add ${list([...(board ? ["G-Body and lead meetings"] : []), ...(runs ? [admin ? "any subteam's meetings" : "your subteam's meetings"] : []), ...(admin || u.execLeadOf.length ? [admin ? "any exec team's meetings" : "your exec team's meetings"] : [])])}.`,
      decides && "At the meeting, open it and press **Open check-in**, then put the code on the big screen. It changes every 20 seconds.",
      decides && "Forgot to run it? Open the past meeting and press **Take attendance**. Anyone you leave blank is marked absent.",
      decides && "To fix one person, press **Change** beside their name and say why. They can see the reason. You can't change your own.",
      decides && "Decide requests under **Excuses**. The person is notified, with your note.",
      board && "Under **Make-up forms**, read why someone missed G-Body and decide whether the absence still counts.",
      (u.oversees || u.execLeadOf.length > 0) && "**Attendance grid** shows everyone's record on one page, with absences against the limit.",
      admin && "**Turnout** compares how many people came to each meeting.",
      f.geofence && decides && "To check location at check-in, add the meeting's latitude and longitude when you edit it.",
    ] }; },
  "/work?assign=1": () => ({
    why: "Give out deliverables: work that gets handed in, reviewed and, if you like, graded.",
    steps: [
      "Press **Assign work**. For each task, choose everyone, a group such as all nEWBs, or particular people.",
      "Put each step on its own line, so people can tick them off.",
      "Add as many tasks as you need before you save, or start from **Copy last week's tasks**.",
      "Open **More options** to grade it, require an upload, or attach a shared folder.",
      "Everyone is notified when you press **Assign**. Untick **Visible now** to save it without telling anyone yet.",
    ] }),
  "/work/plan": (me) => { const { runs } = can(me); return {
    why: "Last week, this week and next week side by side, with who's on what.",
    steps: [
      "Each card shows the task, its steps and who has handed it in.",
      runs && "Press **Carry over** on unfinished work. It copies to the next week for only the people who haven't finished.",
      runs && "Press **Assign for this week** under any week to add to it.",
      "**Present** shows last week and this week full screen. It never shows who is behind.",
    ] }; },
  "/lead/review": () => ({
    why: "Everything handed in that's waiting for your feedback, oldest first.",
    steps: [
      "Press **Open**, then **Review** beside the person's name.",
      "Write feedback, add a score if it's graded, and press **Save review**. They see both.",
      "If being late wasn't their fault, change **Days late** and say why.",
      "To let someone fix their work, open the review again and press **Reopen for changes**.",
      "You can't review your own work. A co-lead or an admin does that.",
    ] }),
  "/lead/members": (me) => { const { runs } = can(me); return {
    why: "One page for each person: attendance, standing, reflections and notes.",
    steps: [
      "Search by name, then open someone to see how they're doing.",
      runs && "After a one-on-one, press **Add a check-in note**. It's private to leads, E-Board and advisors unless you tick **Share with them**.",
      runs && "When someone presents or runs a workshop, press **Log a presentation**. It counts toward their grade.",
      "The list shows who hasn't presented or had a check-in yet.",
    ] }; },
  "/lead/scores": (me) => { const { runs, admin } = can(me); return {
    why: "Weekly effort and subteam evaluations, which both count toward grades.",
    steps: [
      runs && "Pick the week, then press 1 to 5 for each person. It saves right away. Press the same number again to clear it.",
      runs && "Press **Add** under **Evaluation** to give someone's evaluation out of 5.",
      runs && "Someone else scores you.",
      "**So far** and **Status** show each person's estimated standing and what's holding them back.",
      admin && "**Export CSV** downloads the whole gradebook.",
    ] }; },
  "/lead/surveys": (me) => { const { admin, rules: { grading: g } } = can(me); return {
    why: "Record who finished each survey, so it counts toward their grade.",
    steps: [
      "Press **Record** beside a survey, tick the people who finished, check the time and press the **Mark done** button.",
      `Finishing up to ${g.surveyLateHours} hours late earns part credit, so set the time they really finished.`,
      admin && "**Add a survey** sets its link and due date for everyone.",
    ] }; },

  /* ---------- Portal admins ---------- */
  "/admin/at-risk": () => ({
    why: "People at an absence limit, over one, or one absence away.",
    steps: ["Check it weekly, and ask the person's lead to reach out before they go over.", "Open a name to see their full record."] }),
  "/admin/roster": () => ({
    why: "Only people on this list can sign in, and their roles decide what they see.",
    steps: [
      "**Import a CSV** adds or updates many people. You see every change before anything is saved, and nobody is ever removed.",
      "Press **Edit** beside someone to set their subteams, exec team, course and roles. Their walkthrough changes with their role.",
      "When someone leaves, untick **Active**. That signs them out right away and keeps their records.",
      "Use **Remove from roster** only for someone added by mistake.",
      "Keep two or three people under **Portal admins**, so one person leaving can't lock everyone out.",
    ] }),
  "/admin/semester": () => ({
    why: "Dates, grading rules, and which parts of the portal are on.",
    steps: [
      "**What's turned on** hides or shows whole sections for everyone, right away.",
      "Check absence limits, points and the percentage for an S against the syllabus, then press **Save rules**.",
      "**New semester** copies this one's teams and rules. Members can't see it yet.",
      "Import its roster and add its meetings before you press **Make it live**. The old semester becomes read-only.",
    ] }),
  "/admin/operations": () => ({
    why: "Downloads, file storage and the backup of the database.",
    steps: [
      "Check that the last backup worked and how full the storage is.",
      "**Download ZIP** saves every file handed in that week. Uploaded files have no other second copy, so do this regularly and keep the ZIP somewhere private.",
    ] }),
  "/admin/audit": () => ({
    why: "Every change to attendance, excuses, grades and roles, and who made it.",
    steps: ["Filter by the kind of change, then open **What changed** to see before and after.", "Entries can't be edited or deleted."] }),
};

/** Everything this person can open, in the order they'd meet it. */
export function chapters(me: Me): Chapter[] {
  const stop = (to: Stop["to"], title: string): Stop => { const w = WORDS[to](me); return { to, title, why: w.why, steps: w.steps.filter((x): x is string => !!x) }; };
  return [
    ...places(me).map((p) => ({ title: p.label, stops: p.tabs.flatMap(([to, label]) => (to === "/attendance" ? [stop("/checkin", "Check in to a meeting"), stop(to, "Absences and excuses")] : [stop(to, label)])) })),
    ...manage(me).map(([title, items]) => ({ title, stops: items.map(([to, label]) => stop(to, label)) })),
  ];
}
/** Where a stop opens. Assign work is a dialog on its page, and it would cover the instructions. */
export const pageOf = (to: Stop["to"]) => to.split("?")[0]!;

/** "a subteam lead on Business and the Finance exec team" */
export function roleOf(me: Me): string {
  const u = me.user, role = u.isStaff ? "a portal admin" : u.isBoard ? "an E-Board member" : u.isLead ? "a subteam lead" : u.isAdvisor ? "an advisor" : u.execLeadOf.length ? "an exec team lead" : u.isNew ? "a nEWB" : "a member";
  const exec = me.execTeams.find((s) => s.id === u.execTeamId)?.name, on = [...me.subteams.filter((s) => u.subteamIds.includes(s.id)).map((s) => s.name), ...(exec ? [`the ${exec} exec team`] : [])];
  return on.length ? `${role} on ${list(on)}` : role;
}
