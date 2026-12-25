import { manage, type Path, places, yours } from "./nav.ts";
import type { Me } from "./types.ts";

/**
 * The help for every page. The walkthrough's short cards are in cards.ts.
 * `**Like this**` marks the name of a button, tab or heading, and "Show me" finds it on the page by that name. A test fails if a name isn't in the app.
 */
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
      "Your initials at the top right open your account, where you can change your details, sign out or come back to this walkthrough. On a phone, press **Menu**, then **Account**.",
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
      "Only unexcused absences count toward that.",
      lead && a.leadsLosePointsWhenLate && "As a lead, being late to your own subteam's meeting costs you that meeting's points.",
      "Can't make it? Press **Request an excuse**, choose the meeting and give your reason. The syllabus asks for 24 hours' notice, and anything later is marked as short notice.",
      "Missed a G-Body? A **Make-up form** button link appears beside it under **History**. Look through the slides there, then send the form. It's due the next day, and E-Board decides whether the absence still counts.",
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
  "/lead/gbody": () => ({
    why: "Makes the whole G-Body deck, ready for Google Slides.",
    steps: [
      "Pick the meeting. The date and due dates are filled in for you, and so is the latest update each subteam sent in its tracker.",
      "Go down the page and fill in what you need. Untick a part to leave it out. The slides beside it, or below it on a phone, update as you type.",
      "Put each point on its own line. A web address you paste becomes a link.",
      "Under **Your own slides**, add a sign-up form with a code to scan, photos, a leaderboard or a list of names.",
      "Press **Send to Google Slides**. Google asks for permission to add the file to your Drive. The portal can't see anything else there.",
      "Or press **Download PowerPoint** and open it from Google Drive.",
      "To have the live check-in code on the Attendance slide, press **Present with the live code** and show the slides from the portal. Press C to bring the code back on any slide for people who come late. Google Slides can't show a live code, so its Attendance slide has a button that opens it.",
      "Changed something in Google Slides afterward? Bring the deck back in under **Present GBody Slides**. This page only presents what's on it.",
      "Your work is kept in this browser until the next time you open that meeting. It isn't shared with the rest of E-Board, so share the finished slides instead.",
    ] }),
  "/lead/present": () => ({
    why: "Shows your Google Slides from the portal, with the live check-in code on them.",
    steps: [
      "Pick the meeting and paste the link to your deck. In Google Slides it has to be shared with **Anyone with the link**. Rather not? Press **Use a PDF instead**.",
      "The portal finds your attendance slide and puts the code there, over any old one. To move it, drag the box, or pick another slide and press **Put the code on slide** or **Give it its own slide after slide**.",
      "Keep editing in Google Slides. Press **Get the latest** to bring the changes in, even in the middle of presenting. If you moved the code yourself, it stays with its slide.",
      "Press **Present**. The slides open in a second window: move that one to the big screen and make it full screen. Yours has the next slide, your notes, a timer and how many people have checked in.",
      "Check-in opens the first time the code is on the big screen, if it's time. Trying the slides out the day before won't open it.",
      "Arrow keys or a clicker change slides. Press C to bring the code up on any slide, and B for a black screen.",
      "Afterward, people who missed the meeting get the slides with their make-up form. Under **For people who missed it** you can see who opened them, which slides they looked at and for how long.",
    ] }),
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
      board && "Under **Make-up forms**, read why someone missed G-Body, see how much of the slides they looked at, and decide whether the absence still counts.",
      (u.oversees || u.execLeadOf.length > 0) && "**Attendance grid** shows everyone's record on one page, with absences against the limit.",
      admin && "**Turnout** compares how many people came to each meeting.",
      f.geofence && decides && "To check location at check-in, add the meeting's latitude and longitude when you edit it.",
    ] }; },
  "/work?assign=1": (me) => { const { u, f, runs } = can(me), execs = f.development && u.execAssign.length > 0; return {
    why: runs ? "Give out deliverables: work that gets handed in, reviewed and, if you like, graded." : "Give your exec team its work, all in one go.",
    steps: [
      "Press **Assign work**, then pick the team if you run more than one. For each task, choose everyone, a group such as all nEWBs, or particular people.",
      execs && "Your exec team is in the list too. That work shows up under people's **Tasks** and counts toward participation, so you mark it done on **Assign tasks**.",
      "Put each step on its own line, so people can tick them off.",
      runs ? "Add as many tasks as you need before you save. For a subteam, you can start from **Copy last week's tasks**." : "Add as many tasks as you need before you save.",
      runs && "For a subteam, open **More options** to grade it, require an upload, or attach a shared folder.",
      `Everyone is notified when you press **Assign**.${runs ? " Untick **Visible now** to save subteam work without telling anyone yet." : ""}`,
    ] }; },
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

  "/account": () => ({
    why: "Your contact details, major and graduation year. They stay the same from semester to semester.",
    steps: [
      "Change anything that's out of date, then press **Save changes**.",
      "Everything is needed except **Other contact info** and **Birthday**.",
      "Your name, NetID and email come from the roster. If one is wrong, tell a portal admin.",
      "Only you, E-Board and portal admins can see this page's details. The one exception is your birthday, which goes on the EWBirthday calendar for all members, without the year.",
    ] }),
  "/semester-form": () => ({
    why: "A short form about this semester: your enrollment, what goes on our website, and what you want from EWB.",
    steps: [
      "Fill in one part, then press **Next**. Each part saves as you go.",
      "If you're already on ewbcornell.org, the website part shows your profile as it is now. Confirm it's all up to date, or change what isn't. We only ask for what's missing.",
      "No photo on the website yet? That part starts by asking for a headshot. Upload it to the folder, then tick the box.",
      "Need your headshot or a Canvas module first? Press **Finish later** and come back. Home reminds you until it's done.",
      "**Send form** is on the last part. After that, **Change my answers** lets you fix something.",
      "Next semester we fill in your hometown, experience and interests from this one, so you only check them.",
    ] }),
  "/calendar": () => ({
    why: "Your EWB meetings, due dates and everyone's birthdays, in your own calendar app.",
    steps: [
      "On an iPhone or a Mac, press **Add to Apple Calendar**, then confirm.",
      "For Google, press **Add to Google Calendar** on a computer, then confirm. It shows up on your phone after that.",
      "For any other app, press **Copy link** and paste it where the app asks for a calendar URL.",
      "Changes here reach your calendar by themselves, but not right away. Google can take up to a day.",
      "Finished work comes off by itself.",
      "Keep your link to yourself. If someone else gets it, press **Reset link** and add the new one.",
    ] }),
  "/lead/info": (me) => { const { admin } = can(me); return {
    why: "Everyone's contact details and beginning-of-semester form, in one place.",
    steps: [
      "Start with **Form links**. Add this semester's headshot, resume and Canvas links, so members know where to go.",
      "Choose **Still to finish** in the list to see who's left. **Remind** sends them a notification, once a day at most.",
      "Press **Open** beside a name to read their details and answers.",
      `A note under **Enrollment** means their answer doesn't match the roster. The roster decides how they're graded. ${admin ? "Open them and press **Update the roster** to change it." : "Ask a portal admin to change it."}`,
      "**Website updates** lists people who are new or changed something on their profile. **Download updates only** gives you just those. Put them on ewbcornell.org, then press **Mark all done**, or open one person and press **Mark as done**.",
      "**Download CSV** saves everything, including phone numbers and Cornell IDs. Keep that file private, and delete it when you're done.",
    ] }; },
  "/lead/handover": (me) => { const { admin } = can(me); return {
    why: "So the next person in a role doesn't start from nothing.",
    steps: [
      "Find your role and press **Write notes**. Cover what you do, what's unfinished, who to know and where things are.",
      "Add to them during the semester, not only at the end. We remind you two weeks before it's over.",
      "Say where a password is kept, but never write one here.",
      "The notes belong to the role. Whoever has it next opens this page and finds them, along with how your subteam's last semester ended.",
      admin && "The list at the top shows what's missing, such as a subteam with no lead or only one portal admin.",
      admin && "Under **Every role**, press **Hand over**, choose the next person and tick anything else that goes with it. It happens at once, and they're told.",
      admin && "To train someone first, keep the current person in the role too. Take it away later on **Roster**.",
      admin && "Choosing leaders for next semester? Switch to that semester from your account, then do it here before you make it live.",
      admin && "An E-Board position nobody has stays on the list as long as it has notes. If the position is gone for good, clear them.",
      admin && "**Accounts to pass on** lists what has to change hands outside the portal.",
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
      "To pass a role from one person to another, use **Handover** instead. It moves everything in one step.",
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
    { title: yours(me).label, stops: yours(me).tabs.map(([to, label]) => stop(to, label)) },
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

/* ---------- Pages you reach from another page ---------- */

const DETAIL: [match: RegExp, title: string, words: (me: Me) => Words][] = [
  [/^\/attendance\/makeup\/./, "Make-up form", () => ({
    why: "Catch up on a G-Body you missed, then tell E-Board why.",
    steps: ["Go through the slides with **Next**, or swipe. **Make it bigger** fills your screen, and turning your phone sideways makes them bigger still.", "The line under the slides says which ones you still have to look at. A slide counts after 3 seconds.", "E-Board can see which slides you opened and for how long.", "Fill in the form and press **Send to E-Board**. It's due the day after the meeting. You can still send it later, but it's marked late."] })],
  [/^\/manage$/, "Manage", (me) => { const { admin } = can(me); return {
    why: "Everything you run, on one page.",
    steps: ["Each line opens a page. What's listed depends on the teams you lead and your role.", "**Help** on any of those pages explains that one.", admin && "The **Admin** list is only for portal admins."] }; }],
  [/^\/walkthrough$/, "Walkthrough", () => ({
    why: "A guided tour of the portal, and help for every page.",
    steps: ["Start a walkthrough to go through your pages one step at a time. You can leave and pick it up again.", "Or open any page listed here to read how it works.", "Nothing you do in a practice step is saved."] })],
  [/^\/work\/./, "One piece of work", (me) => { const { own, runs, reads } = can(me); return {
    why: own ? "Read what's asked, do it, and hand it in here." : "What was asked for, and who has handed it in.",
    steps: [
      own && "Tick each step under **Your work** as you finish it. Ticks save on their own.",
      own && "Add a note, a file or a link. If it says **Upload required**, a link alone isn't enough.",
      own && "**Save progress** keeps your work, but your lead can't see it yet. **Hand in** sends it.",
      own && "Handed it in too soon? Press **Change what I handed in**. That works until your lead reviews it.",
      own && "If you're doing it with other people, whoever hands it in does it for everyone.",
      runs && "Under **Everyone's work**, press **Review** beside a name to give feedback and a score.",
      runs && "**Carry over** makes a copy due next week for only the people who haven't finished.",
      runs && "**Edit** changes the task, who it's for or when it's due. Once someone has handed it in, hide it instead of deleting it.",
      reads && !runs && "Under **Everyone's work**, press **Open** to read what someone handed in. Leads do the scoring.",
    ] }; }],
  [/^\/lead\/attendance\/./, "One meeting", (me) => { const { decides, rules: { attendance: a } } = can(me); return {
    why: decides ? "Run check-in, watch who arrives, and fix anyone's attendance." : "Who was expected at this meeting, and who came.",
    steps: [
      decides && `Press **Open check-in** and put the code on the big screen. People can check in from ${times(a.opensBeforeMin, "minute")} before the start until the meeting ends.`,
      decides && "Closed the code by accident? **Show the code** brings it back.",
      "The list updates by itself as people check in.",
      decides && "Press **Change** beside one name, or **Edit attendance** to do the whole list. Each change needs a reason, and the person can see it.",
      decides && "Once check-in has run, anyone who never checked in and has no excuse is marked absent when the meeting ends.",
      decides && "A flagged check-in still counts. Mark that person yourself to clear the flag.",
      decides && "You can't change your own attendance. Someone else who runs the meeting does that.",
    ] }; }],
  [/^\/lead\/members\/./, "One member", (me) => { const { runs } = can(me); return {
    why: "One person's attendance, standing, reflections, tasks and notes.",
    steps: [
      "Their absences are at the top, then their standing and what's in the way of passing.",
      "Press **Read** beside a reflection to see their answers.",
      runs && "After a one-on-one, press **Add a check-in note**. It's private to leads, E-Board and advisors unless you tick **Share with them**.",
      runs && "When they present or run a workshop, press **Log a presentation**. It counts toward their grade.",
    ] }; }],
  [/^\/issues\/[^/]+\/triage$/, "Triage", (me) => { const { runs } = can(me); return {
    why: "New issues from members, waiting for someone to sort them.",
    steps: [runs ? "Open an issue and give it a **Status** to accept it. It moves to the board." : "Your new issues wait here until a lead gives them a status.", runs && "If it isn't needed, set the status to canceled or duplicate.", "Issues that leads create skip this page."] }; }],
  [/^\/issues\/([^/]+\/cycles|cycle)\/./, "One cycle", (me) => { const { own, runs } = can(me); return {
    why: "One sprint: what's in it, who's doing it, and how far along it is.",
    steps: [
      own && "If your subteam grades cycles, press **Submit cycle** before it ends. Your lead gets a snapshot of the issues assigned to you.",
      own && "You can submit again until your lead reviews it. It uses your issues as they are then.",
      "On the chart, the dashed line is all the work and the solid line is what's finished. When they meet, the cycle is done.",
      "**By person** shows each person's share.",
      runs && "**Edit cycle** changes its name, dates or length. Review submissions from **Open the deliverable to review**.",
    ] }; }],
  [/^\/issues\/[^/]+\/cycles$/, "Cycles", (me) => { const { runs } = can(me); return {
    why: "Sprints that run Monday to Sunday.",
    steps: ["Open the one marked **Current** to see this sprint's work.", "Unfinished issues move to the next cycle by themselves.", runs && "**Plan cycles to the end of the semester** makes them all at once. **New cycle** adds one."] }; }],
  [/^\/issues\/[^/]+\/projects\/./, "One project", (me) => { const { u, own, runs } = can(me); return {
    why: "A group of issues that lead to one outcome.",
    steps: ["The bar shows how many of its issues are done.", "**Milestones** split it into stages with their own dates.", (own || u.isStaff) && "To add an issue, open that issue and choose this project under **Project**.", (own || u.isStaff) && "**Edit** changes its dates, lead and milestones.", runs && "Deleting a project keeps its issues."] }; }],
  [/^\/issues\/[^/]+\/projects$/, "Projects", (me) => { const { u, own } = can(me); return {
    why: "Bigger pieces of work, each made of several issues.",
    steps: ["Open one to see its issues and milestones.", (own || u.isStaff) && "Press **New project** to start one. Give it a start and target date so it shows on the **Roadmap**."] }; }],
  [/^\/issues\/[^/]+\/roadmap$/, "Roadmap", () => ({
    why: "Every project on a timeline for the semester.",
    steps: ["Each bar is a project, filled in as its issues are finished. Open one for details.", "The red line is today.", "On a phone, swipe the chart sideways to see later months.", "A project needs a start or target date to show up here."] })],
  [/^\/issues\/[^/]+\/settings$/, "Tracker settings", (me) => { const { runs } = can(me); return {
    why: "How one subteam's issue tracker works.",
    steps: [
      !runs && "Only this subteam's leads can change these.",
      runs && "**Issue key** is the short name in front of each issue's number, such as SWD-12.",
      runs && "Tick **Cycles replace weekly deliverables** to have members submit their cycle instead of uploading work.",
      runs && "**Statuses** are the stages an issue moves through. **Labels** and **Issue templates** are optional.",
      runs && "**Import from Linear** brings existing issues across. Running it again updates them without making copies.",
      runs && "**Keep in sync** connects Linear and GitHub, so changes there show up here.",
    ] }; }],
  [/^\/issues\/[^/]+$/, "A subteam's issues", (me) => { const { u, own } = can(me), work = own || u.isStaff; return {
    why: "Everything one subteam is working on.",
    steps: [
      "**Active** is what's being done now. **Backlog** is for later. **All** includes finished work.",
      "Use the filter box to find an issue by its title or ID.",
      "Open an issue to read it, comment, or see its files.",
      work && "Press **New issue** to add something. Give it a clear title. The rest is optional.",
      work && "Tick several issues to change them all at once.",
      "**Cycles**, **Projects** and **Roadmap** show the same issues by sprint, by goal and over time.",
    ] }; }],
  [/^\/issue\/./, "One issue", (me) => { const { u, own, runs } = can(me), work = own || u.isStaff; return {
    why: "One thing to do, with its status, files and discussion.",
    steps: [
      work && "Change its **Status** as you go, so others know where it stands. On a phone, that's below the discussion.",
      work && "Set yourself as the **Assignee** when you take it on.",
      work && "Write updates under **Activity**. Press **Comment** to post one.",
      work && "Split bigger work with **Add sub-issue**.",
      work && "Add drawings and photos with **Edit files**.",
      !work && "You can read everything here. Only the subteam's members can change it.",
      runs && "**Archive** hides an issue without losing it.",
    ] }; }],
];

/* ---------- Common questions ---------- */

/** What people get stuck on, for the pages a member uses most. */
export interface Question { q: string; a: string }
const QUESTIONS: Partial<Record<string, (me: Me) => (Question | false)[]>> = {
  "/": (me) => { const { u } = can(me); return [
    { q: "A friend has pages I don't. Why?", a: "What you see depends on your subteam and your role. If something's missing, ask your subteam lead." },
    { q: "How do I get to the other pages?", a: "On a phone, press **Menu** at the top. On a computer, the pages are listed across the top." },
    !!u.memberId && { q: "Will I get an email when something's due?", a: "Check **Due soon** and the bell. Decisions, feedback and deadlines show up there." },
  ]; },
  "/checkin": () => [
    { q: "It says the code isn't right.", a: "The code changes every 20 seconds. Type the one that's on the screen now." },
    { q: "I checked in, but nothing happened.", a: "You'll see a blue screen welcoming you to the meeting. If you didn't, check in again. Doing it twice does no harm." },
    { q: "My phone is dead.", a: "Tell whoever is running the meeting before you leave. They can mark you by hand." },
  ],
  "/attendance": () => [
    { q: "I was there, but it says I was absent.", a: "Tell the person who ran the meeting, or your subteam lead. They can change it, and you'll see their note under **History**." },
    { q: "I sent an excuse. What happens now?", a: "It says **Waiting for a decision** until someone decides. Then you get a notification." },
    { q: "I don't need my excuse any more.", a: "Press **Withdraw** beside it while it's still waiting." },
  ],
  "/work": (me) => (can(me).own ? [
    { q: "I handed in the wrong thing.", a: "Open it and press **Change what I handed in**. That works until your lead reviews it. After that, ask them to reopen it." },
    { q: "I missed the due date.", a: "You can still hand it in. It's marked late." },
    { q: "It won't let me hand in.", a: "Add a note, a file or a link first, or tick every step. Some work needs an uploaded file, and says so at the top." },
  ] : []),
  "/tasks": () => [
    { q: "I finished, but there's no Mark done button.", a: "It's an exec team task. Tell the person who gave it to you, and they'll mark it done." },
    { q: "I marked the wrong one done.", a: "Press **Reopen** beside it." },
  ],
  "/canvas": (me) => (can(me).own ? [{ q: "I marked it done. Why isn't it confirmed?", a: "It's confirmed the next time the Canvas gradebook is uploaded here. You don't need to do anything else." }] : []),
  "/onboarding/team": (me) => (can(me).u.isNew ? [
    { q: "I can't find my group.", a: "Groups may not be set yet. Once they are, yours says (yours) beside its name." },
    { q: "It says someone saved a newer version.", a: "A teammate saved while you were writing. Copy your text, reload the page, and add it to theirs." },
    { q: "We missed the deadline.", a: "Each week's update closes on Sunday at 11:59 PM, New York time. Write the next one, and tell your lead." },
  ] : []),
  "/onboarding/subteam": (me) => (can(me).u.isNew ? [
    { q: "One item has no button.", a: "Your lead signs that one off. Tell them once you've done it." },
    { q: "I marked something done by mistake.", a: "Press **Undo** beside it." },
  ] : []),
  "/grades": () => [
    { q: "Is this my real grade?", a: "No, it's an estimate from what's recorded here. Canvas has the official record." },
    { q: "Something looks wrong.", a: "Ask your subteam lead. They can check what's been recorded." },
  ],
  "/development": () => [{ q: "Can I change a reflection after I send it?", a: "Yes. Press **Edit** beside it." }],
};
QUESTIONS["/work/"] = QUESTIONS["/work"];

/* ---------- Finding the right help ---------- */

export interface Guide { title: string; why: string; steps: string[]; /** Something else done on the same page, such as assigning work. */ also?: { title: string; steps: string[] }; questions: Question[] }
const ANY: Words = { why: "This page isn't in the guide yet.", steps: ["Go to **Home** to start again."] };
/** Someone followed a link to a page that isn't one of theirs. */
const NOT_THEIRS: Guide = { title: "Not in your menu", why: "This page is for another role, or it's turned off right now.", steps: ["Go to **Home** to get back to your own pages.", "If you should have it, ask your subteam lead."], questions: [] };
/** The help for whatever page is open. */
export function guideFor(me: Me, pathname: string): Guide {
  const path = pathname.replace(/(.)\/+$/, "$1"), stops = chapters(me).flatMap((c) => c.stops), clean = (w: Words) => ({ why: w.why, steps: w.steps.filter((x): x is string => !!x) });
  if (path in WORDS && !stops.some((s) => s.to === path)) return NOT_THEIRS;
  const known = path in WORDS, d = known ? undefined : DETAIL.find(([re]) => re.test(path));
  const words = clean(known ? WORDS[path as Stop["to"]](me) : d?.[2](me) ?? ANY), assign = path === "/work" ? stops.find((s) => s.to === "/work?assign=1") : undefined;
  return { ...words, title: d?.[1] ?? stops.find((s) => s.to === path)?.title ?? "Help", ...(assign ? { also: { title: assign.title, steps: assign.steps } } : {}), questions: (QUESTIONS[path.startsWith("/work/") && path !== "/work/plan" ? "/work/" : path]?.(me) ?? []).filter((x): x is Question => !!x) };
}
