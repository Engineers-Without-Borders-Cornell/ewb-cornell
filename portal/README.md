# EWB Cornell Member Portal

Attendance, deliverables, onboarding and standing for Engineers Without Borders at Cornell. It is one Cloudflare Worker that serves the website and its API, with a D1 database, and it runs on free plans with no payment method.

**Contents:** [Run it locally](#run-it-locally) · [First-time setup](#first-time-setup) · [Deploy a change](#deploy-a-change) · [Each semester](#each-semester) · [Backups and restoring](#backups-and-restoring) · [Handover checklist](#handover-checklist) · [How the code is laid out](#how-the-code-is-laid-out) · [Limits and known gaps](#limits-and-known-gaps)

**This folder sits in the public website repository, so anyone can read the code.** Every grade and attendance record here is a private education record. Never put a real roster, a database export or a key in this repository. The `private/` folder is ignored by git for that reason.

## Run it locally

You need [Node](https://nodejs.org) 22 or newer. No accounts are required.

```bash
cd portal
npm install
npm run db:reset   # creates a local database and fills it with invented people
npm run dev        # http://localhost:8787
```

Choose **Continue as Local Admin**, then **Open demo mode** to look around Fall 2026 as any role. That button exists only on localhost. The live site offers Google alone.

| Command | What it does |
|---|---|
| `npm test` | All tests, against a real local database |
| `npm run typecheck` | Checks types |
| `npm run check:access` | Fails if code outside `worker/access` reads member data |
| `npm run db:reset` | Wipes the **local** database and fills it again |

Stop the dev server before `db:reset`.

## First-time setup

Do all of this signed in as the club's account, **ewbcornell@gmail.com**. Never use a personal NetID or personal Gmail, or the portal leaves when you do. Allow about an hour.

### 1. GitHub

The portal lives in the `portal/` folder of the website's repository. Run every command in this guide from that folder. The website stays on GitHub Pages exactly as before, with no change to its hosting or DNS. GitHub Pages only serves static files and can't run the portal's server code, so the portal runs separately on Cloudflare at its own `workers.dev` address, and the website's Member Login button links there. `_config.yml` in the repository's main folder keeps this source code off ewbcornell.org. Make ewbcornell@gmail.com an owner of the organization alongside the current E-Board admins.

### 2. Cloudflare

Create a free account with two-factor sign-in. Skip anything that asks for a card. Then:

```bash
npx wrangler login
npx wrangler d1 create ewb-portal
```

Copy the `database_id` it prints into `wrangler.jsonc`, replacing `REPLACE_WITH_DATABASE_ID`. Then:

```bash
npm run deploy
```

It prints your address, such as `https://ewb-portal.<account>.workers.dev`. Sign-in won't work yet.

### 3. Google sign-in

In [Google Cloud](https://console.cloud.google.com), create a project called `EWB Portal`.

1. Open **Google Auth Platform** and set up the consent screen. The audience is **External**, because the club's Gmail isn't part of Cornell's Google Workspace.
2. Under **Audience**, press **Publish app** so the status is **In production**. In Testing, only listed test users can sign in.
3. Under **Clients**, create a **Web application** client. Add your portal's address (no slash at the end) as an **Authorized JavaScript origin**. Leave **Authorized redirect URIs** empty: sign-in uses Google's popup. If Google ever says `redirect_uri_mismatch`, someone has changed the button to a redirect.
4. Copy the client ID. It's used in step 5. Sign-in doesn't use the client secret.

The portal asks members only for their name and email, so Google doesn't need to review it. E-Board members who send slides to Google Slides are also asked to let the portal add files to their Drive (`drive.file`). That covers only files the portal adds, and Google doesn't review it either. It accepts `cornell.edu` accounts only, and only people on the roster.

### 4. Google Drive, where files are kept

In the same Google Cloud project:

1. Under **APIs & Services**, turn on the **Google Drive API**.
2. Under **Clients**, create a second client of type **Desktop app** and download its JSON file.
3. Run the command below and open the link it prints, signed in as the club's account.

```bash
npm run drive:setup -- ~/Downloads/client_secret_XXXX.json
```

This creates two folders in the club's Drive, **EWB Portal Files** and **EWB Portal Backups**, and saves four keys to `private/drive-secrets.json`. The portal can see only files it made itself, nothing else in the Drive.

Don't share those folders or open them to a link. Someone with folder access could read every submission without going through the portal. Leave the **EWB Portal Backups** folder where it is, since the backup finds it by name. Deleting files in **EWB Portal Files** breaks downloads in the portal.

### 5. Secrets

```bash
npx wrangler secret bulk private/drive-secrets.json --env production
```

```bash
npx wrangler secret put GOOGLE_CLIENT_ID --env production
```

```bash
openssl rand -hex 32 | npx wrangler secret put SESSION_KEY --env production
```

```bash
openssl rand -hex 32 | npx wrangler secret put QR_KEY --env production
```

`OPS_KEY` is needed here and in GitHub (see [Backups](#backups-and-restoring)), so generate it with `openssl rand -hex 32`, keep a copy for a moment, and paste it when asked:

```bash
npx wrangler secret put OPS_KEY --env production
```

Until all of these exist, the portal refuses to sign anyone in. To change one later, run its command again. Changing `SESSION_KEY` signs everyone out.

### 6. Semesters, the first admin and the roster

```bash
npm run seed -- --remote
```

Run that **once only**. It creates an empty Spring 2027 and the Fall 2026 demo. Then make yourself the first admin:

```bash
npm run admin -- abc123 "Your Name" --remote
```

Sign in to the portal, open **Roster**, and import the roster CSV. After that, add a second admin at the bottom of that page, so one person leaving can't lock everyone out.

Check the semester's dates and the G-Body calendar in **Semester settings** and **Meetings** before the first meeting. Run through a check-in with two or three phones before relying on it with sixty.

If nobody ran check-in, whoever runs that meeting can open it under **Manage, Meetings** and choose **Take attendance** or **Edit attendance**. It needs a reason, nobody can mark themselves, anyone left blank in a past meeting is marked absent, and every change goes in the audit log.

The Worker is placed next to the database (`placement` in `wrangler.jsonc`), because each page asks the database several questions. Moving the database means changing that too.

### Optional: email and Slack

Notifications always appear in the portal. To send them elsewhere too, set `SLACK_WEBHOOK_URL`, or `EMAIL_API_KEY` and `EMAIL_FROM` (a [Resend](https://resend.com) account), with `wrangler secret put`, then turn them on in **Semester settings**. Messages carry counts, never names or grades.

## Connected to the website's login page

`/login/` on ewbcornell.org has one button, which opens the portal. The logo on the portal's sign-in page and **Sign out** both go back to it. If the portal's address changes, update the link in `login/index.html` in the repository's main folder, `web/src/pages/login.tsx` and `web/src/App.tsx`.

## Deploy a change

```bash
npm test
npm run deploy
```

Always use `npm run deploy`, never plain `wrangler deploy`. The script targets the live site and applies database changes first.

To change the database, edit `worker/db/schema.ts`, run `npm run db:generate`, read the SQL it writes, and back up first. Never edit a migration that has already been applied.

## Each semester

1. **Semester settings → New semester.** It copies teams, rules and what's turned on from the semester you're viewing. You're switched to the new one, which members can't see yet.
2. Check the rules against the new syllabus: absence limits, points and the percentage for an S. All of them are editable there.
3. **Roster → Import a CSV.** You see every change before anything is saved. A semester can't go live with an empty roster.
4. Add the G-Body dates in **Meetings**, skipping breaks. Subteam leads add their own.
5. Open **Member info → Form links** and check the headshot folder, resume folder and Canvas safety course that the beginning-of-semester form points to. They live in the semester's settings, not in this public repository, and a new semester starts with a copy. To load them from a file instead: `npm run form-links -- private/form-links.json --remote`.
6. Open **Handover** while you're still viewing the new semester. It lists any subteam, exec team or E-Board gap. Notes from past leaders are already there.
7. Press **Make it live**. The old semester's final standings are saved and it becomes read-only. Anyone not on the new roster can no longer sign in.

### Account details and the beginning-of-semester form

- **Manage account** holds what almost never changes: Cornell ID number, phone, major, graduation year, and optionally other contact info and a birthday. It belongs to the person, so it carries over every semester. Name, NetID and email come from the roster.
- **Semester form** is filled in once a semester, in four parts that save as people go. Only the ideas for socials are optional.
- **The website part** reads the person's profile from the public [Members page](https://ewbcornell.org/members/), matching on NetID. They confirm it's all up to date or change what isn't, and fill in whatever is missing. Someone who isn't on the website fills in everything, starting with what they wrote last semester. The first sign-in takes major and graduation year from there too.
- **Website updates** on Member info flags everyone who is new or changed something, sends E-Board a notification once a day at most, and downloads a CSV of only those people. A flag clears when the website shows the same thing, or when E-Board marks it done. New headshots only clear by marking them done. The rules are in `shared/website.ts`, and `worker/lib/website.ts` reads the page. It relies on the `data-member` attribute on each member card, so keep that if you redesign the page.
- The first time someone signs in, they fill in their account before anything else, then go to the form. They can finish the form later, and Home reminds them. Checking in to a meeting is never held up by either one.
- **Member info** (E-Board and portal admins) shows who still has to finish, sends a reminder, reads the answers and downloads a CSV. The download is logged. The CSV has Cornell IDs and phone numbers, so keep it out of this repository and delete it when you're done.
- What someone says about enrollment never changes the roster, because the roster decides how they're graded. Member info marks where the two differ, and an admin can update the roster from there.
- Turn it all off with **First sign-in setup and beginning-of-semester form** in Semester settings. The questions and rules are in `shared/forms.ts`. Tests: `test/forms.test.ts` and `test/website.test.ts`.

### Everyone's own calendar

**Calendar**, beside Manage account, gives each person a private link with buttons for Apple Calendar and Google Calendar. It holds the meetings they're invited to, what they still have to hand in, and every active member's birthday without the year.

- `worker/access/calendar.ts` decides what's on it, and `worker/lib/ics.ts` writes the file. Tests: `test/calendar.test.ts`. A new kind of due date needs a line in `eventsFor`.
- Calendar apps can't sign in, so the signed link is the key. Never put grades, absences or excuses on it. **Reset link** replaces it. Someone taken off the roster gets an empty calendar.
- The app decides how often to check. Google can take up to a day, and only adds a calendar from a link on a computer.
- Links are signed with `SESSION_KEY`. Changing that key breaks everyone's link, so they'd have to add their calendar again.

### Handing over a role

**Manage > Handover** is for everyone with a leadership role: E-Board, subteam leads, exec team leads and portal admins.

- **Notes** belong to the role, not the person or the semester. Whoever has the role next finds them, along with what the subteam sent in at the end of last semester (never "What was difficult"). Only people with that role and portal admins can read them. The audit log keeps every earlier version.
- **Hand over** (portal admins) moves a role, and anything else ticked with it, in one step. An E-Board position moves with its title. Someone who now leads a subteam they weren't on is added to it, and their main subteam stays the same. The other person can keep the role for a while to train them.
- An admin can hand over their own roles, but can't give themselves any. Portal admin access can be given at the same time. It's only taken away on **Roster**, by another admin, so there's always one.
- The top of the page lists gaps: roles nobody has, a single admin, admins who aren't on this semester's roster, and roles with no notes.
- Two weeks before the semester ends, everyone whose notes haven't changed for a month gets a reminder.

Notes are filed under the role's name (`subteam:domestic`, `eboard:president`). Renaming a subteam copies its notes to the new name. Changing an E-Board title on the roster starts a new set. The old title stays on the list as a position nobody has until someone clears its notes. The code is in `worker/access/handover.ts`, and the tests are in `test/handover.test.ts`.

### Project tracker and GBody slides

Subteam leads fill in **Manage > Project tracker** each week, due Saturday at 11:59 PM New York time. A subteam's tracker is open to its own leads and the E-Board members on it. **Subteam Slide Generator for GBody** turns an entry into a PowerPoint slide. The slide is made in the browser, and a template someone chooses never leaves their computer.

`public/ewb-template.pptx` is the EWB Cornell Template cut down to its title layout. To change the look, edit that layout in PowerPoint and save over the file. It's public, so keep anything private out of it.

### The whole G-Body deck

**Manage > GBody Slide Generator** is for E-Board. It fills in the date, the assignments due in the next four weeks and each subteam's latest submitted tracker entry. All of E-Board gets what every subteam did and what's next, but never drafts or what a team found difficult, and the trackers themselves stay limited to each subteam's own people. E-Board adds the rest: the question of the day, announcements, sign-up forms, photos, leaderboards. Long lists carry on to another slide.

- **Send to Google Slides** puts the deck in the person's own Drive, straight from their browser. The portal's server never sees the file or the permission. It needs the **Google Drive API** turned on in the same Google Cloud project as sign-in (step 4 above). It can't be tried on localhost, where there's no real Google client ID.
- **Download PowerPoint** makes the same deck as a `.pptx`.
- **Manage > Present GBody Slides** brings an edited deck back from Google Slides and presents it with the live code on it. See [Presenting from Google Slides](#presenting-from-google-slides).
- **Present with the live code** shows the deck from the portal (`/present/gbody/<meeting>`), with the real rotating code on the Attendance slide. Arrow keys and clickers work, **C** shows the code over any slide and **F** goes full screen. It presents the draft in that browser, so edits made in Google Slides aren't in it.
- Google Slides and PowerPoint can't show a live page, and a picture of the code would expire in under a minute. Their Attendance slide has a button to `/present/attendance/<meeting>`, which goes straight to the full-screen code.
- Both open check-in by themselves, but only from ten minutes before the meeting (or whatever Semester settings says). An open check-in marks everyone who didn't scan absent, so rehearsing the slides must never start one (`web/src/lib/live.tsx`).
- Drafts, pictures included, are kept in that browser only (`web/src/lib/keep.ts`).
- The look comes from past decks and is set in `web/src/lib/deck.ts`: Source Serif 4 and Montserrat, in red or EWB blue. The preview and the file are drawn from the same list of boxes, so change it once.

### Presenting from Google Slides

**Manage > Present GBody Slides** (E-Board) copies a deck into the portal as a PDF, one per meeting, and **Get the latest** refreshes it.

- **Getting the deck.** The Worker asks Google for its own export (`/api/meetings/google/<id>/pdf`), which works when the deck is shared with anyone who has the link. It also reads the PowerPoint export for speaker notes and keeps only the text. For a deck made by the generator, the browser can ask for it with the person's `drive.file` permission instead, which needs the Google Drive API turned on. A PDF from a computer always works, without notes.
- **The live code.** The browser reads each slide's text, finds the attendance slide, and covers an old code or the space under the title. With no such slide, the code gets its own. A spot someone picked by hand follows its slide by title when the deck is refreshed. The rules are in `shared/deck.ts`.
- **Presenting.** `/present/slides/<meeting>` is the big screen and `/present/slides/<meeting>/presenter` is the presenter's. They stay in step through the browser, so both have to be open in the same browser. Only the big screen opens check-in, and only once it's time.
- **People who missed it.** After the meeting, anyone marked absent, excused or waiting on an excuse can open the slides at `/attendance/makeup/<meeting>`. Speaker notes are never sent to them. The portal records when they opened the slides and the seconds each one was on screen, in `deck_views`. A slide counts after 3 seconds, a page left alone for 2 minutes stops counting, and the total can't grow faster than the clock. What they'd seen is copied onto the make-up form when they send it.
- **Storage.** Only the latest PDF is kept. The weekly cleanup removes replaced copies.

### The walkthrough

Home offers a short walkthrough of the basics until someone starts it or says no. It runs as small cards along the bottom of the phone, over the real pages, and outlines the thing each card talks about. People press the real menu and tabs, answer two questions, and check in with a practice code that never leaves the browser. Leads and admins have a second or third set for the pages they run. `/walkthrough` (in the account menu) lists them all. Progress is kept in the browser, so nothing is stored about who has taken it.

**Help**, at the top of every page, explains the page that's open. "Show me" beside a step points at the real button. Full-screen presenting views don't have it.

- `web/src/lib/walkthrough.ts`: the help for each page, and common questions.
- `web/src/lib/cards.ts`: the walkthrough's cards. Keep each to about 25 words.
- `web/src/lib/coach.tsx`: the card, the outline and the Help sheet.

It reads the same lists as the menu (`web/src/lib/nav.ts`), so it always matches someone's role and what's turned on. **When you add a page or rename a button, update both files.** `npm test` fails if a page has no help, or if the help names a button that isn't in the app.

### Who sees what

| Who | What they can open |
| --- | --- |
| Portal admins | Everything, including the roster, settings and every subteam |
| E-Board | G-Body and lead meetings, make-up forms and onboarding, plus the subteams and exec team they're on. They can give tasks to any exec team, and see everyone's account details and semester form |
| Subteam leads | The subteams they lead, and onboarding. They can give tasks on their subteam and on the exec team they're on |
| Advisors | The subteams they're on, read only |
| nEWBs | Their own records and subteams, and Onboarding |
| Members | Their own records and subteams |

An admin sets all of this on **Roster**. Someone can be on several subteams: they get the same access to each, but only the main one counts toward attendance limits and grades. Subteam tasks can be marked done by the person who has them. Exec team tasks count toward participation, so whoever assigned one, or the team's lead, marks it done. The rules are in `worker/access/context.ts`, and `test/permissions.test.ts` checks every route against them. Subteam leads and advisors can't see anyone else's account details or semester form.

### The roster file

For a first setup you can load this file without signing in. Keep it in `private/`, which git ignores:

```bash
npm run roster -- private/roster.csv --remote
```


| Column | Notes |
|---|---|
| `netid`, `name` | Required |
| `subteam` | Must match a subteam's name. For someone on several, separate them with `;`. The first is their main one |
| `roles` | `member`, `newb`, `subteam_lead`, `exec_lead`, `eboard`, `advisor`. Separate several with `;` |
| `credits`, `exec_team`, `title` | Optional |
| `course` | `3400`, `1400` or `none`. 1400 members are graded on attendance and deliverables only |
| `login_email` | Only if it isn't `<netid>@cornell.edu`. Use the address Google shows after sign-in |
| `is_new`, `joined_on` | Meetings before `joined_on` don't count for that person |

Importing never removes anyone. When someone leaves, open them on the roster and turn off **Active**. That signs them out at once and keeps their records. For someone added by mistake, press **Remove from roster** instead. It only works while they have no attendance, work or other records.

## Backups and restoring

`.github/workflows/portal-backup.yml`, in the repository's main folder, runs on Sunday nights once `BACKUP_PUBLIC_KEY` is set. GitHub pauses scheduled runs in a public repository after 60 days without activity, so check on it after long breaks. It exports the database, encrypts it, and copies it to **EWB Portal Backups** in the club's Drive. If `SHARED_DRIVE_ID` is set, it then puts a second copy in **EWB Portal Backups (encrypted)** in EWB's Cornell shared drive. If only that second copy fails, the run on GitHub turns red but the portal still says the backup worked. It only ever adds files. It also reports to the portal, which shows the result under **Exports and backups** and warns E-Board if backups stop or the Drive passes 80%.

### Set it up

Run `node scripts/backup-setup.ts <link to the shared drive>` and it does steps 1 to 3 for you, then starts a backup. By hand:

1. Install [age](https://github.com/FiloSottile/age) 1.3 or newer (older ones can't open these backups) and run `age-keygen -o ewb-backup-key.txt`. **Put that whole file in the E-Board's password manager, then delete it from your computer.** Without it, no backup can be opened.
2. In Cloudflare, create an API token with one permission, **Account → D1 → Edit**.
3. In the GitHub repository, open **Settings → Secrets and variables → Actions** and add:

| Secrets | From |
|---|---|
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Step 2, and the Cloudflare dashboard |
| `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET`, `DRIVE_REFRESH_TOKEN` | `private/drive-secrets.json` |
| `OPS_KEY` | The same value as in step 5 above |

| Variables | Value |
|---|---|
| `BACKUP_PUBLIC_KEY` | The `age1…` line from step 1. It's safe to show |
| `PORTAL_URL` | The portal's address, no slash at the end |
| `SHARED_DRIVE_ID` | Optional. The last part of the Cornell shared drive's link. ewbcornell@gmail.com has to be able to add files there |
| `BACKUP_FREQUENCY` | Optional. `monthly` runs it on the first Sunday only |

4. Open **Actions → Portal backup → Run workflow** and check that it appears in the portal. Then delete `private/drive-secrets.json`.

### Restore

**For a mistake in the last 7 days,** Cloudflare can rewind the live database. This replaces everything since that time, so agree on it first:

```bash
npx wrangler d1 time-travel restore ewb-portal --env production --timestamp=2027-02-08T15:00:00Z
```

**From a backup file,** load it into a new database, so the old one stays untouched:

```bash
age -d -i ewb-backup-key.txt -o dump.sql ewb-portal-2027-02-07.sql.age
```

```bash
npx wrangler d1 create ewb-portal-restored
```

```bash
npx wrangler d1 execute ewb-portal-restored --remote --file dump.sql
```

Put the new database's name and ID in the `production` section of `wrangler.jsonc`, and update the database name in `package.json`, `scripts/d1.ts` and `backup.yml`. Run `npm run deploy`, check the portal, then delete `dump.sql`. Practice this once a year.

### What isn't backed up

Uploaded files live in the club's Drive and **have no automatic second copy**. A file deleted there stays in Drive's trash for 30 days. For a real second copy, download each week's ZIP from **Exports and backups**, and keep it somewhere access-controlled.

## Handover checklist

Every semester:

- [ ] Review the owners of the GitHub organization and remove people who have left.
- [ ] Review portal admins. Keep at least two, and make sure both are on this semester's roster. Warnings about backups only go to admins who are.
- [ ] Check that the last backup worked, and how full the Drive is.

When E-Board, leads or the person who looks after the portal change, start in the portal: **Manage > Handover** moves the roles and shows what's missing. Do that while the outgoing people can still answer questions. When E-Board changes, also:

- [ ] Change the ewbcornell@gmail.com password, and set its recovery phone and email to the incoming E-Board.
- [ ] Sign that account out of other devices, and replace its two-factor method and backup codes.
- [ ] Hand over the password manager, including `ewb-backup-key.txt`.
- [ ] Run `npm run drive:setup` again if backups or uploads stop. A password change can disconnect Drive. Then update the Drive values in both Cloudflare and GitHub. This makes new folders. Uploaded files stay where they are and keep working, as long as you use the same Google Cloud client.
- [ ] Walk the next maintainer through one deploy and one practice restore.

Everything the portal depends on belongs to ewbcornell@gmail.com: Cloudflare, the Google Cloud project, the Drive, and any email or Slack connection.

## How the code is laid out

```
shared/          rules both sides use: limits, grades, dates, CSV, file types
worker/access/   the only code that may read or change member data. Permissions live here.
worker/routes/   web addresses and input checks, no database code
worker/db/       tables
web/src/pages/   screens
scripts/         seed, first admin, Drive setup, dump ordering
test/            permissions for every route and role, rules, full flows
```

If you add a route, `test/permissions.test.ts` fails until you state who may use it. That is deliberate. [PLAN.md](PLAN.md) has the permission table, the formulas and the reasons behind decisions.

Two traps:

- Use `rawStmt` for hand-written SQL inside a batch. Drizzle's `db.run` with values can't be batched.
- Get the database from `openDb`. Plain D1 batches mix up columns that share a name across joined tables.

## Limits and known gaps

- **Free plan:** 100,000 requests a day, and 50 database queries and 10 ms of CPU per request. The heaviest pages stay under 30 queries, which a test enforces.
- **Storage:** the Drive's 15 GB is shared with the club's Gmail. The portal stops taking uploads at 12 GB (`STORAGE_CAP_GB`).
- **Rotating codes slow down sharing but can't prevent it.** Someone in the room could forward the link within about 40 seconds. Device flags, the headcount on the screen and the optional location check are there to catch that.
- **Computed standings are an estimate.** Canvas and the faculty advisor decide the grade.

## Issue tracker (Linear-style)

Under **Work → Issues**, behind the `tickets` feature flag. Each subteam's leads turn it on under **Issues → (subteam) → Settings** and pick a key like `SWD`.

- **Issues:** `SWD-12` IDs, statuses (editable workflow), priority, assignee, labels, estimates, due dates, sub-issues, blocks / blocked by / related / duplicate, comments, files, history. Members' new issues land in **Triage**; leads' go to Todo.
- **Views:** list or board (drag to change status, assignee, priority, project or cycle), filters, grouping, ordering, saved views (personal or shared), templates.
- **Cycles, projects, roadmap:** weekly cycles (Monday to Sunday, New York time) with a burn-up chart; unfinished issues roll to the next cycle on the 5-minute cron. Projects have milestones and show on a timeline.
- **Keyboard:** Ctrl K / ⌘K search and commands; `C` new issue; `J`/`K` move; `Enter` open; `X` select; `S` `P` `A` `L` `E` change status, priority, assignee, labels, estimate; `I` assign to me; `/` filter; `?` help.
- **Cycles replace deliverables (optional, per subteam):** each current or upcoming cycle gets a normal weekly deliverable. Members press **Submit cycle**, which submits a snapshot of their issues; leads review and score it on **Review work** as usual, so the gradebook is unchanged. Turning it off hides only upcoming cycle deliverables nobody has submitted.
- **Linear import:** Settings → Import from Linear. Paste a personal API key (used for that import only, never stored), pick the Linear team, and it pages through issues, statuses, labels, projects, cycles, sub-issues and comments. Re-running updates instead of duplicating. People match by Cornell email.
- **Webhooks** (signed, outside the session and CSRF checks): `POST /api/hooks/linear/:subteamId` (Linear-Signature, keeps the portal in step with Linear) and `POST /api/hooks/github/:subteamId` (X-Hub-Signature-256; a PR naming `SWD-12` links to it, moves it to In Review when opened and Done when merged). Secrets live in `ticket_teams`, set from Settings.
- **Project tracker:** "Draft from issues" fills empty sections of the weekly entry from done, in-progress, blocked and planned issues.

Data: migration `0003_tickets.sql` only adds tables. Tests: `test/tickets.test.ts` and the permission matrix.

## Assigning work (deliverables)

- **Assign work** (Work → Deliverables, or Manage) gives one or many tasks in one go: each to everyone, to a group (all nEWBs, all leads) or to any people, with its own steps. "Copy last week's tasks" starts from the week before. Shared options: due date (this Sunday, next Sunday or any time), whether it counts toward the grade, whether ticking it done is enough, whether an upload is required, and shared links (like the Drive folder).
- **Exec teams:** an exec team's lead, and E-Board, can pick an exec team in the same **Assign work** window. That work is saved as tasks, so it shows under **Tasks**, counts toward participation, and never touches a subteam's grades.
- **Handing in:** tick steps, write a note, add files or links, or just mark it done when allowed. "Save progress" keeps work without handing it in. For pairs and groups set to hand in together, one person hands in for everyone and each person is still reviewed on their own.
- **Weekly plan** (`/work/plan`): last week, this week and next week for a subteam, who's on each task and who's handed in. **Carry over** copies unfinished work to the next week for only the people who hadn't finished. **Present** shows Last Week and This Week full screen, with no names of who's behind.
- **Files:** PDFs, images, video, Office files, ZIP, AutoCAD (`.dwg`, `.dxf`), EPANET (`.inp`, `.net`, `.rpt`), CSV, text and Google Earth (`.kml`, `.kmz`), up to 100 MB; larger work goes in as a Google Drive link. A DWG needs a PDF plot or a DXF export beside it, since browsers can't draw a DWG.
- **DXF drawings are drawn in the portal** (`web/src/lib/dxf.tsx`, using `dxf-parser`): lines, polylines with arcs, circles, arcs, ellipses, splines, text and blocks, with zoom and pan. Hatches and 3D are skipped; binary DXF and files over 40 MB fall back to a download. They show in meeting mode and behind "View drawing" wherever files are listed.
- **Meeting mode** shows PDFs page by page, images, video, DXF drawings and Drive previews. Group work is shown once, under everyone's names. From the weekly plan's Present view, "Show what everyone handed in" opens meeting mode on last week's work and returns to the plan.
- Work for named people counts toward only their grades, and only they get notified and reminded. Migration `0004_flexible_deliverables.sql` only adds columns and one table. Tests: `test/assign.test.ts`.
