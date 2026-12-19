# EWB Cornell Member Portal: design

How the portal works and why. All six phases are built. For setup and running it, see the [README](README.md).

Contents: [1 Decisions](#1-decisions) · [2 Where the brief was adjusted](#2-where-the-brief-was-adjusted) · [3 Architecture](#3-architecture) · [4 Data model](#4-data-model) · [5 Permissions](#5-permission-matrix) · [6 Rules](#6-rules-and-formulas) · [7 Routes](#7-routes) · [8 Tests](#8-tests)

---

## 1. Decisions

| Question | Decided |
|---|---|
| Which semester is live | Spring 2027. Fall 2026 is a demo with invented people and its own clock. |
| Storing records on club accounts | Accepted, because access is controlled. Database backups are also encrypted. |
| Payment method | None. Uploaded files go in the club's Google Drive rather than Cloudflare R2. |
| Late arrival | Never an absence. Leads lose that subteam meeting's points, as the syllabus says. |
| How long check-in lasts | From 10 minutes before until the meeting ends. The code still changes every 20 seconds. |
| G-Body make-up form | Restores the absence only if E-Board decides to, based on the reason given. |
| NetIDs | Follow the public website where it and the syllabus disagree. |
| Deliverable parts total 55, not 50 | Scaled to 50. Editable each semester. |
| Leads' subteam attendance | Split evenly between lead meetings and subteam meetings. Editable. |
| G-Body points | The share of countable meetings attended, times 15. |
| Subteam evaluations (5 points) | Entered by subteam leads. E-Board enters them for leads. |
| ENGRG 1400 | Graded here on attendance and deliverables only. Everything is still tracked. |
| Canvas "Attendance" is out of 36 | Exported as G-Body 15 + subteam 15 + participation 6. **An inference: please confirm it with whoever grades in Canvas.** |

---

## 2. Where the brief was adjusted

Following the brief literally would have broken something in these places.

| Brief says | Problem | What was built |
|---|---|---|
| Scan the QR, sign in if needed, then check in. Codes last for the current or previous 20-second window. | A first-time sign-in takes longer than 40 seconds, so the code is stale on return. The first meeting would fail for nearly everyone. | The server checks the code **at scan time**, before sign-in, and sets a signed cookie that holds the spot in that browser until the meeting ends. Sign-in then completes the check-in. |
| Allowlist by the part of the email before `@cornell.edu`. | The faculty advisor's address is their name, not a NetID. | Match on a `login_email` field, defaulting to `<netid>@cornell.edu`, with an override in the roster. |
| Subteam leads approve excuses and enter scores for their subteam. | Leads are members of their own subteam, so they could approve their own excuses and score themselves. Business has only one lead. | **Nobody can act on their own record.** It goes to a co-lead or E-Board. Scores for leads come from E-Board. |
| Export attendance as a Canvas CSV in Phase 2. | Canvas matches on its own student ID, section and an exact column heading, none of which the portal knows. | E-Board uploads a Canvas gradebook export once. The portal stores those values, and our export reuses them. |
| A TA uploads the Canvas CSV. | There is no TA role, and `advisor` is read-only. | E-Board uploads the file a TA sends. A `ta` role can be added later. |
| Uploads up to 100 MB, streamed through the Worker. | 100 MB is also Cloudflare's limit for one request on the free plan, and one dropped connection restarts the whole file. | Upload in 10 MB parts that resume after a drop. Same 100 MB cap per file. |
| R2 for files, copied weekly to Drive. | R2 needs a payment method, even at $0. | Files go straight to Drive through the same permission checks. R2 remains the local test store, and `worker/lib/storage.ts` is the only file to change if the club adds a card. **The cost: files have no automatic second copy.** |
| E-Board downloads a ZIP of a week's submissions. | 60 people with large files won't fit in browser memory. | Stream the ZIP to disk file by file. Show the total size first and offer one ZIP per subteam. |
| Embedded Google Drive previews in meeting mode. | Embeds depend on the presenter's Google session, and some browsers block the cookies they need. | Show the embed, with an always-visible "Open in Drive" button. Recommend uploads for presentations. |
| Show Office files in meeting mode (implied by the allowed types). | Browsers can't render them, and online viewers would need a public URL. | Offer a download button, and prompt submitters to attach a PDF too. |

**One correction:** Google's 7-day expiry in Testing mode doesn't apply to apps that request only basic profile scopes. "In production" is still right, because Testing admits only listed test users. The expiry *does* apply to the Drive backup token.

---

## 3. Architecture

### 3.1 Shape

```
Phone / laptop ──> Cloudflare Worker (one deploy)
                     ├─ static assets: React app (free, no Worker request used)
                     ├─ /api/*  Hono ─> access layer ─> D1 (Drizzle)
                     ├─ /api/files/* ─> permission check ─> club Google Drive (private)
                     └─ scheduled()  every 5 minutes
GitHub Actions (weekly) ─> D1 export, reorder, encrypt ─> rclone copy ─> club Drive
```

### 3.2 Repository

See the README for the layout. The portal is the `portal/` folder of the public website repository, so its code is readable by anyone. Source PDFs and real rosters stay out of it, because they contain students' names. Seed data uses invented people.

### 3.3 Staying inside the free tier

Checked against Cloudflare's documentation in December 2026.

| Limit | Design response |
|---|---|
| 10 ms CPU per request and per cron run | Keep the server to queries and simple arithmetic. Parse CSVs and build ZIPs in the browser; the server validates rows in chunks. |
| 50 D1 queries per request; a `batch()` counts as one | Use batches for imports and closing sessions. No query inside a loop. |
| 100 bound values per query | Chunk multi-row inserts by column count. |
| 5M rows read per day | An index on every filter. A full-team attendance page reads about 4,000 rows, so roughly 1,000 loads a day would fit. |
| 100k rows written per day | Refresh a session's expiry at most once a day, not on every request. |
| 100k requests per day | The presenter screen polls every 5 seconds, or about 720 requests per hour-long meeting. The live roster page checks every 15 seconds while it is open. Nothing else polls. |
| 5 cron triggers per account | One trigger, every 5 minutes, which runs whatever is due. |

### 3.4 Sign-in and sessions

1. Google's popup returns an access token, which the page sends to `/api/auth/google`. Only `openid email profile` is requested.
2. The Worker asks Google about the token and checks `aud` (it was issued to this portal), `expires_in`, `email_verified` and `hd == "cornell.edu"`.
3. It looks up `login_email` among active members of the current semester, or holders of a global admin grant. No match shows "Ask your E-Board to add you". Nothing is created automatically.
4. It sets an HttpOnly, Secure, SameSite=Lax signed cookie with a random token. D1 stores only the token's hash, so a leaked backup can't be used to sign in. Expiry is 14 days, sliding.
5. Deactivating a member revokes their sessions immediately.

**CSRF:** state-changing routes require a matching `Origin` and a custom header. The backup report is signed with its own key instead.

**First admin:** created by a documented command-line script. `admin` is the one role not tied to a semester, so a new semester can't lock maintainers out.

### 3.5 Files

- Keys are random. The original filename is stored only in D1.
- Type is checked by extension **and** by the file's leading bytes. SVG and HTML are refused because they can run scripts.
- `/api/files/:id` checks permission on every request, supports byte ranges so video can seek, and sends `nosniff` with a restrictive content policy.
- Uploads that never finish are cleaned up after 24 hours.

### 3.6 Backups

The workflow exports D1, puts the dump in an order that can be loaded (`shared/dump.ts`; Cloudflare's own order can't), **encrypts it** with a public key, and runs `rclone copy` to Drive. The private key stays in E-Board's password manager, never in GitHub.

- Access is limited to files the portal created (`drive.file`). The Google app must be "In production" or its token expires weekly.
- The job reports back to the portal, which warns E-Board when the Drive passes 80% or when backups stop.
- Restoring was rehearsed on a local database: every table, row, index and trigger matched.

### 3.7 Look and feel

Minimal and mobile first. The live site's colors: `#F9F9F9` page, `#14253B` ink, `#1A66B0` for buttons and links. Gambarino for headings and key numbers, loaded from Fontshare, and the device's own sans for everything else. Hairlines and space instead of boxes. Five places for members (Home, Attendance, Work, Onboarding, Standing), as a bottom bar on phones. Leads and E-Board get one more, Manage. Tables become labelled blocks on phones. Light theme only. Attendance states always have an icon and a word as well as a color.

---

## 4. Data model

The source of truth is `worker/db/schema.ts`. These tables show the intent. The build differs in a few ways:

- `meeting_types` and `grade_categories` became part of each semester's `settings`, so one form edits every rule.
- `manual_grades` is `evaluations`.
- `files` records which store holds each file.
- `makeup_forms` has a reason and E-Board's decision.
- `sessions` remembers which semester or demo person you're viewing.
- Notifications belong to a membership, not a person.
- Executive tasks have no quality score.

Conventions: text IDs (random, sortable). Timestamps are UTC milliseconds, and deadlines are entered and shown in `America/New_York`. "Member" below means a person's **membership in one semester**, which is how every record is tied to a semester. `→` marks a foreign key. Indexes beyond primary keys are in the last column.

### 4.1 People and semesters

| Table | Key columns | Unique / indexes |
|---|---|---|
| `semesters` | name, starts_on, ends_on, status (draft, active, archived), settings (JSON, validated) | one active at a time |
| `people` | netid, login_email, name | U netid; U login_email |
| `admin_grants` | →people, granted_by | U person |
| `subteams` | →semester, name, slug, sort, active | U (semester, slug) |
| `exec_teams` | →semester, name, slug | U (semester, slug) |
| `members` | →semester, →person, →subteam (nullable), →exec_team (nullable), course (3400, 1400, none), credits, is_new, joined_on, active | U (semester, person); (semester, subteam); (semester, exec_team) |
| `member_roles` | →member, role, →subteam or →exec_team scope, title | U (member, role, scope) |
| `sessions` | token_hash, →person, expires_at, refreshed_at, revoked_at | U token_hash; person; expires_at |
| `feature_flags` | →semester, key, enabled | U (semester, key) |
| `audit_log` | →semester, actor, action, entity_type, entity_id, subject member, before, after, note, at | (semester, at); (entity_type, entity_id); (subject, at) |

`audit_log` is append-only, enforced by database triggers that reject updates and deletes. `title` holds labels such as "Talent Officer".

### 4.2 Attendance

| Table | Key columns | Unique / indexes |
|---|---|---|
| `meeting_types` | →semester, kind (gbody, subteam, lead, exec), absence_limit, opens_before_min, late_after_min, points settings | U (semester, kind) |
| `meetings` | →semester, →type, →subteam or →exec_team, title, starts_at, ends_at, location, slides_url, status (scheduled, cancelled, done), geofence | (semester, starts_at); (subteam, starts_at); (exec_team, starts_at) |
| `attendance_sessions` | →meeting, opened_by, opens_at, closes_at, finalized_at | U meeting; (finalized_at, closes_at) |
| `attendance_records` | →meeting, →member, status (present, late, absent, pending, excused), source (qr, code, manual, system), checked_in_at, device_hash, geofence_pass, flagged, flag_reason, note | **U (meeting, member)**; (member, meeting); (meeting, device_hash) |
| `excuses` | →meeting, →member, category, details, submitted_at, is_late_notice, status (pending, approved, denied, withdrawn), decided_by, decision_note | U (meeting, member); (status, meeting); member |
| `makeup_forms` | →meeting, →member, breakout_response, questions, due_at, submitted_at | U (meeting, member) |

Coordinates are never stored. The browser sends them, the Worker computes pass or fail, and they are discarded.

### 4.3 Files and deliverables

| Table | Key columns | Unique / indexes |
|---|---|---|
| `files` | →semester, owner member, r2_key, filename, mime, size, status (uploading, ready, deleted), multipart_id | U r2_key; owner; (status, created_at) |
| `attachments` | entity_type, entity_id, kind (file, drive, linear, github, link), →file, url, drive_file_id, sort | (entity_type, entity_id); file |
| `deliverables` | →semester, →subteam, title, description, kind (weekly, midterm, final, presentation, other), week_of, due_at, points, is_major, upload_required, published | (semester, subteam, due_at) |
| `submissions` | →deliverable, →member, notes, status (draft, submitted, reviewed), submitted_at, days_late, late_override, override_note, score, feedback, reviewed_by, present_order | U (deliverable, member); (member, submitted_at); (deliverable, status) |

`attachments` is shared by submissions, group updates, checklist proof, phase resources and Canvas screenshots. A file's permission always comes from whatever it is attached to.

### 4.4 Member development

| Table | Key columns | Unique / indexes |
|---|---|---|
| `onboarding_projects` | →semester, title, brief, status | semester |
| `onboarding_phases` | →project, title, brief, due_at, sort | (project, sort) |
| `onboarding_groups` | →project, name, presentation_at, present_order | project |
| `onboarding_group_members` | →group, →member, →project | U (project, member); group |
| `group_updates` | →group, →phase (nullable), week_of, progress, next_steps, blockers, contributions, due_at, submitted_at, updated_by, version | U (group, week_of) |
| `comments` | entity_type, entity_id, author, body, at | (entity_type, entity_id, at) |
| `checklist_items` | →subteam, title, description, kind (done, proof, signoff), due_at, sort | (subteam, sort) |
| `checklist_progress` | →item, →member, status, proof_text, completed_at, signed_off_by | U (item, member); member |
| `reflections` | →semester, kind (goals, midterm, final), prompts (JSON), due_at | U (semester, kind) |
| `reflection_responses` | →reflection, →member, answers (JSON), submitted_at | U (reflection, member); member |
| `presentations` | →member, title, kind (presentation, workshop), given_on, score, logged_by | member |
| `checkin_notes` | →member, author, body, met_on, shared_at | (member, met_on) |
| `exec_tasks` | →exec_team, →member, title, due_at, completed_at, completed_by, quality | (exec_team, due_at); member |

The `version` on group updates stops two members silently overwriting each other: the second save shows the newer text and asks.

The example PDF fits this directly: four phases (April 13, 20, 27 and May 4, 2026), four groups of six, and reference links and images as phase resources. It lists only one date per phase, so a phase has one due date and no start date.

### 4.5 Canvas and gradebook

| Table | Key columns | Unique / indexes |
|---|---|---|
| `canvas_identities` | →member, canvas_id, sis_user_id, section, student_label | U member |
| `canvas_assignments` | →semester, name, due_at, points, url, canvas_column, sort | (semester, sort) |
| `canvas_statuses` | →assignment, →member, self_reported_at, confirmed_at, score, →import | U (assignment, member); member |
| `canvas_imports` | →semester, uploaded_by, at, matched, unmatched (JSON) | (semester, at) |
| `grade_categories` | →semester, key, →parent, weight, formula (JSON), sort | U (semester, key) |
| `weekly_scores` | →member, week_of, score (1 to 5), note, scored_by | U (member, week_of) |
| `manual_grades` | →member, category key, points, note, entered_by | U (member, category) |
| `project_snapshots` | →subteam, project, partners, goal, phase, mentor, milestone, version | subteam is the key |
| `progress_entries` | →subteam, week_of, written_by, seven text answers, submitted_at, version. Leads and E-Board only | U (subteam, week) |
| `surveys` | →semester, title, url, due_at | (semester, due_at) |
| `survey_statuses` | →survey, →member, completed_at, recorded_by | U (survey, member); member |

Final grades are **computed, not stored**, so they can't drift from the underlying records. Archiving a semester saves one snapshot per member.

### 4.6 Operations

| Table | Key columns | Unique / indexes |
|---|---|---|
| `notifications` | →person, →semester, kind, title, link, dedupe_key, read_at, at | U (person, dedupe_key); (person, read_at, at) |
| `job_runs` | job, run_key, started_at, finished_at, status, detail | U (job, run_key) |
| `rate_limits` | key, window, count | U (key, window) |
| `grade_snapshots` | →member, totals (JSON), at | U member |

`dedupe_key` and `run_key` make jobs safe to run twice: a reminder can't go out again, and a session can't be closed twice.

---

## 5. Permission matrix

**Own** = own records only · **Sub** = own subteam · **Exec** = own executive team · **All** = whole semester · **R** = read · **W** = read and change · – = no access. People with several roles get the union.

| Data or action | Member | Subteam lead | Exec lead | E-Board | Advisor | Admin |
|---|---|---|---|---|---|---|
| Own dashboard, attendance, scores, submissions | Own R | Own R | Own R | Own R | – | Own R |
| Attendance records | Own R | Sub W (subteam meetings), Sub R (other types) | Exec W | All W | All R | All W |
| Open an attendance session | – | Sub | Exec | All | – | All |
| Submit an excuse or make-up form | Own W | Own W | Own W | Own W | – | Own W |
| Decide excuses: subteam meeting | – | Sub W | – | All W | – | All W |
| Decide excuses: G-Body, lead meeting | – | – | – | All W | – | All W |
| Decide excuses: exec meeting | – | – | Exec W | All W | – | All W |
| Excuse **details** (may be medical) | Own R | Subteam meetings only | Exec meetings only | All R | All R | All R |
| At-risk list | – | Sub R | Exec R (exec meetings) | All R | All R | All R |
| Create deliverables | – | Sub W | – | All W | – | All W |
| Submissions | Own W | Sub R | – | All R | All R | All R |
| Submission scores and feedback | Own R | Sub W | – | All W | All R | All W |
| Subteam's and onboarding group's shared work | Sub R, own group R | Sub R, all groups R | Own R | All R | All R | All R |
| Group weekly update | Own group W until deadline | All groups R + comment | Own group | All R + comment | All R | All R + comment |
| Onboarding projects and groups | R | R | R | All W | All R | All W |
| Subteam checklist: items, sign-off | Own progress W | Sub W | – | All W | All R | All W |
| Reflections | Own W | Sub R | – | All R | All R | All R |
| Check-in notes | Shared ones about self, R | Sub W | – | All W | All R | All W |
| Exec tasks | Own R | Own R | Exec W | All W | All R | All W |
| Weekly 1 to 5 scores, evaluations | Own R | Sub W | – | All W | All R | All W |
| Computed grade and S/U status | Own R, if flag on | Sub R | – | All R | All R | All R |
| Canvas list | R, own self-report W | R, Sub status R | R | All W | All R | All W |
| Roster, semesters, meeting calendar | – | Sub meetings W | Exec meetings W | All W | All R | All W |
| Gradebook settings, exports, imports | – | – | – | All W | All R | All W |
| Feature flags | – | – | – | W | R | W |
| Grant `admin`, configure integrations | – | – | – | – | – | W |
| Grant any other role | – | – | – | W | – | W |
| Audit log | – | – | – | All R | All R | All R |

Rules that override the table:

1. **No one acts on their own record.** This covers excuses, attendance overrides, scores, sign-offs and role grants, for every role including admin. An own excuse goes to another eligible approver.
2. **Archived semesters are read-only.** An admin can reopen one, and that is audited.
3. **"Shared work" means the work, not the grade.** Subteam-mates can open submitted files and notes, but never scores, feedback, lateness or comments.
4. A turned-off feature flag blocks the API as well as hiding the page.

**Enforcement:** `worker/access/` exports functions such as `scopeForUser(user)`, `listAttendance(scope, filter)` and `getSubmission(scope, id)`. Scope is a required argument, so a route can't query without one. A lint rule and a CI check block importing the database tables anywhere else. A record outside your scope returns 404, so the API doesn't confirm it exists.

---

## 6. Rules and formulas

Each is a pure function in `shared/rules/`, unit tested, with its numbers stored in semester settings.

**Absence limits.** Used = `absent` records on meetings that weren't cancelled. `excused` and `pending` don't count. Limits: G-Body 4, subteam 3, lead 2, exec 3.

| Remaining | Shown as |
|---|---|
| 2 or more | OK |
| 1 | Amber, "1 absence left" |
| 0 | Red, "At the limit" |
| Below 0 | Red, "Over the limit: cannot pass" |

**Who is expected.** Worked out when the session closes: active members in that meeting's audience who joined on or before the meeting date. Someone added mid-semester isn't marked absent for earlier meetings.

**QR token.** `session id + window number + HMAC-SHA256`, where the window is `floor(time / 20 s)` on the server's clock. The current and previous windows are accepted. The 6-character code comes from the same HMAC, uses letters and digits that can't be confused, and allows 10 attempts per member per 5 minutes.

A rotating code makes sharing harder, not impossible: someone in the room could forward the link within about 40 seconds. The device flag, headcount and optional geofence are there for that.

**Closing.** Check-in stops at the end time itself. The job that writes absences runs within about 5 minutes after. If an excuse is approved later, the record moves from absent or pending to excused.

**Excuse routing.** G-Body and lead meetings go to E-Board; subteam meetings to that subteam's other leads, or E-Board if there are none; exec meetings to that team's lead, or E-Board if it's their own. Requests under 24 hours before the start are accepted and marked late notice.

**Make-up form.** Due 24 hours after the meeting ends. E-Board reads the reason and chooses whether to restore the absence.

**Grade categories** (weights editable):

| Category | Weight | Calculation |
|---|---|---|
| G-Body attendance | 15 | Attended ÷ countable meetings. Excused meetings leave the count . |
| Subteam attendance | 15 | Same. Leads split evenly between lead and subteam meetings, and lose points when late. |
| Participation | 6 | Half exec attendance, half completed tasks. The syllabus gives no split, so this is an assumption. |
| Surveys | 4 | Equal shares. On time 100%, under 48 hours late 50%, then 0. |
| Subteam evaluations | 5 | Entered by the subteam lead. |
| Reflections | 5 | One third each. |
| Deliverables | 50 | Four parts below, scaled from 55 to 50. |
| – Quality | 25 | Points earned ÷ points possible. |
| – Responsiveness | 15 | 15 minus 1 per day late on major deliverables, minimum 0. Part days round up. |
| – Presentations | 5 | Lead's score. Nothing logged = 0 at semester end. |
| – Weekly effort | 10 | See below. |

**Weekly effort.** The syllabus defines only full credit: an average near 4 with at least one 5. The portal uses `10 × min(1, average ÷ 4)`, capped at 9 without a 5. The page shows the formula and the member's numbers.

**S/U status.** S needs all of: at least 90%, every attendance limit met, and membership of an executive team. Each unmet condition is shown with its reason. Until everything is graded, the page says "on track so far" and leaves ungraded work out, rather than showing a low score.

**Canvas mirror.** The 11 listed assignments total 109 points and don't map one-to-one to the syllabus categories. The portal treats them as a checklist and never feeds them into the computed grade.

---

## 7. Routes

### Pages

| Path | Who | Purpose |
|---|---|---|
| `/` | All | Dashboard by role: limits, deadlines, anything waiting on you |
| `/checkin` | All | Scan landing, 6-character code |
| `/attendance`, `/attendance/excuses` | All | Own history; submit and follow excuses |
| `/attendance/makeup/:meetingId` | Members | G-Body absence form |
| `/work`, `/work/:id` | All | Own deliverables; submit; feedback |
| `/onboarding/team`, `/onboarding/subteam` | All | NEWB project and groups; subteam checklist |
| `/development` | All | Reflections, presentations, shared notes, exec tasks |
| `/canvas`, `/grades` | All | Canvas checklist; own standing |
| `/lead/attendance`, `/lead/review`, `/lead/scores`, `/lead/members/:id` | Leads, E-Board | Grid and excuses; review queue; weekly scores; member view |
| `/exec` | Exec leads, E-Board | Exec attendance and tasks |
| `/present/session/:id` | Session openers | Full-screen QR |
| `/present/meeting/:subteam/:week`, `/present/onboarding/:projectId` | Leads, E-Board | Meeting mode |
| `/admin/*` | E-Board, admin | At-risk, roster, semester, meetings, flags, gradebook, exports, backups, audit |

### API

All under `/api`, with Zod validation on every input and one error format. `worker/routes/` is the list, one file per module, and `test/permissions.test.ts` names every route with who may use it.

---

## 8. Tests

Vitest, running in Cloudflare's local Workers runtime against a real local D1.

| Area | What is proved |
|---|---|
| **Permissions** (required) | Every row in section 5, as a table-driven test against the live API. Includes: a member can't read another's records, a lead can't reach another subteam, and nobody can approve their own excuse. A new route without a permission test fails CI. |
| Attendance limits | Excused, pending and cancelled; exactly at, below and over each limit; members who joined mid-semester |
| QR window | Current, previous, expired, future and tampered tokens; a held spot surviving a slow sign-in |
| Excuse routing | Each type, sole lead, own excuse, 24-hour boundary |
| Dates | Deadlines across both daylight saving changes |
| Grades | Each category, the 55-to-50 scaling, the effort formula, 89.9% against 90% |
| Canvas CSV | Points Possible row, unmatched rows, duplicates, quoted names, a full export and import round trip |
| Files | Fake extensions, DWG without PDF, reading someone else's file |

Full journeys, such as scan, sign in and check in, run through the API in these tests. The screens themselves were checked by hand in a browser at desktop and phone widths. There are no automated browser tests.

---

## References

- Cloudflare: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [R2 pricing](https://developers.cloudflare.com/r2/pricing/), [R2 setup](https://developers.cloudflare.com/r2/get-started/)
- Google: [OAuth token expiry](https://developers.google.com/identity/protocols/oauth2), [Workspace control of third-party apps](https://support.google.com/a/answer/60757)
- Cornell: [academic calendar](https://catalog.cornell.edu/enrollment-credit-requirements/academic-calendar/)
- Canvas CSV format: [University of Alberta guide](https://support.eclass.ualberta.ca/Knowledgebase/Article/View/580/55/importing-grades-into-canvas). Not yet checked against a real export from the course.
