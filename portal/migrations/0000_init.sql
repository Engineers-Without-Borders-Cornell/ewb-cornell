CREATE TABLE `admin_grants` (
	`person_id` text PRIMARY KEY NOT NULL,
	`granted_by` text,
	`at` integer NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`kind` text NOT NULL,
	`file_id` text,
	`url` text,
	`drive_file_id` text,
	`label` text,
	`sort` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `attachments_entity` ON `attachments` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `attachments_file` ON `attachments` (`file_id`);--> statement-breakpoint
CREATE TABLE `attendance_records` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`member_id` text NOT NULL,
	`status` text NOT NULL,
	`source` text NOT NULL,
	`at` integer NOT NULL,
	`device_hash` text,
	`geofence_pass` integer,
	`flagged` integer DEFAULT false NOT NULL,
	`flag_reason` text,
	`note` text,
	FOREIGN KEY (`meeting_id`) REFERENCES `meetings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_once` ON `attendance_records` (`meeting_id`,`member_id`);--> statement-breakpoint
CREATE INDEX `attendance_member` ON `attendance_records` (`member_id`,`meeting_id`);--> statement-breakpoint
CREATE INDEX `attendance_device` ON `attendance_records` (`meeting_id`,`device_hash`);--> statement-breakpoint
CREATE TABLE `attendance_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`opened_by` text NOT NULL,
	`opened_at` integer NOT NULL,
	`closes_at` integer NOT NULL,
	`finalized_at` integer,
	FOREIGN KEY (`meeting_id`) REFERENCES `meetings`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_meeting` ON `attendance_sessions` (`meeting_id`);--> statement-breakpoint
CREATE INDEX `session_open` ON `attendance_sessions` (`finalized_at`,`closes_at`);--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text,
	`actor_person_id` text,
	`actor_name` text NOT NULL,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`subject_member_id` text,
	`before` text,
	`after` text,
	`note` text,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_semester` ON `audit_log` (`semester_id`,`at`);--> statement-breakpoint
CREATE INDEX `audit_entity` ON `audit_log` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `audit_subject` ON `audit_log` (`subject_member_id`,`at`);--> statement-breakpoint
CREATE TABLE `canvas_assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text NOT NULL,
	`name` text NOT NULL,
	`due_at` integer,
	`points` real NOT NULL,
	`url` text,
	`canvas_column` text,
	`sort` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `canvas_semester` ON `canvas_assignments` (`semester_id`,`sort`);--> statement-breakpoint
CREATE TABLE `canvas_identities` (
	`member_id` text PRIMARY KEY NOT NULL,
	`canvas_id` text NOT NULL,
	`sis_user_id` text DEFAULT '' NOT NULL,
	`section` text DEFAULT '' NOT NULL,
	`student_label` text NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `canvas_imports` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text NOT NULL,
	`uploaded_by` text NOT NULL,
	`at` integer NOT NULL,
	`matched` integer NOT NULL,
	`has_sis_user_id` integer DEFAULT false NOT NULL,
	`unmatched` text NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `imports_semester` ON `canvas_imports` (`semester_id`,`at`);--> statement-breakpoint
CREATE TABLE `canvas_statuses` (
	`assignment_id` text NOT NULL,
	`member_id` text NOT NULL,
	`self_reported_at` integer,
	`confirmed_at` integer,
	`score` real,
	`import_id` text,
	PRIMARY KEY(`assignment_id`, `member_id`),
	FOREIGN KEY (`assignment_id`) REFERENCES `canvas_assignments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `canvas_status_member` ON `canvas_statuses` (`member_id`);--> statement-breakpoint
CREATE TABLE `checkin_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`author_person_id` text NOT NULL,
	`author_name` text NOT NULL,
	`body` text NOT NULL,
	`met_on` text NOT NULL,
	`shared_at` integer,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `notes_member` ON `checkin_notes` (`member_id`,`met_on`);--> statement-breakpoint
CREATE TABLE `checklist_items` (
	`id` text PRIMARY KEY NOT NULL,
	`subteam_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`kind` text NOT NULL,
	`due_at` integer,
	`sort` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `checklist_subteam` ON `checklist_items` (`subteam_id`,`sort`);--> statement-breakpoint
CREATE TABLE `checklist_progress` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`member_id` text NOT NULL,
	`status` text NOT NULL,
	`proof_text` text,
	`updated_at` integer NOT NULL,
	`signed_off_by` text,
	FOREIGN KEY (`item_id`) REFERENCES `checklist_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `checklist_once` ON `checklist_progress` (`item_id`,`member_id`);--> statement-breakpoint
CREATE INDEX `checklist_member` ON `checklist_progress` (`member_id`);--> statement-breakpoint
CREATE TABLE `comments` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`author_person_id` text NOT NULL,
	`author_name` text NOT NULL,
	`body` text NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `comments_entity` ON `comments` (`entity_type`,`entity_id`,`at`);--> statement-breakpoint
CREATE TABLE `deliverables` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text NOT NULL,
	`subteam_id` text,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`kind` text NOT NULL,
	`week_of` text NOT NULL,
	`due_at` integer NOT NULL,
	`points` real NOT NULL,
	`is_major` integer DEFAULT false NOT NULL,
	`upload_required` integer DEFAULT false NOT NULL,
	`published` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `deliverables_due` ON `deliverables` (`semester_id`,`due_at`);--> statement-breakpoint
CREATE INDEX `deliverables_subteam` ON `deliverables` (`subteam_id`,`week_of`);--> statement-breakpoint
CREATE TABLE `evaluations` (
	`member_id` text PRIMARY KEY NOT NULL,
	`score` real NOT NULL,
	`note` text,
	`scored_by` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `excuses` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`member_id` text NOT NULL,
	`category` text NOT NULL,
	`details` text NOT NULL,
	`submitted_at` integer NOT NULL,
	`late_notice` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`decided_by` text,
	`decided_at` integer,
	`decision_note` text,
	FOREIGN KEY (`meeting_id`) REFERENCES `meetings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `excuse_once` ON `excuses` (`meeting_id`,`member_id`);--> statement-breakpoint
CREATE INDEX `excuse_status` ON `excuses` (`status`,`meeting_id`);--> statement-breakpoint
CREATE INDEX `excuse_member` ON `excuses` (`member_id`);--> statement-breakpoint
CREATE TABLE `exec_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`exec_team_id` text NOT NULL,
	`member_id` text NOT NULL,
	`title` text NOT NULL,
	`due_at` integer,
	`completed_at` integer,
	`completed_by` text,
	FOREIGN KEY (`exec_team_id`) REFERENCES `exec_teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `tasks_team` ON `exec_tasks` (`exec_team_id`,`due_at`);--> statement-breakpoint
CREATE INDEX `tasks_member` ON `exec_tasks` (`member_id`);--> statement-breakpoint
CREATE TABLE `exec_teams` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exec_teams_slug` ON `exec_teams` (`semester_id`,`slug`);--> statement-breakpoint
CREATE TABLE `feature_flags` (
	`semester_id` text NOT NULL,
	`key` text NOT NULL,
	`enabled` integer NOT NULL,
	PRIMARY KEY(`semester_id`, `key`),
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `files` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text NOT NULL,
	`owner_member_id` text,
	`owner_person_id` text NOT NULL,
	`provider` text NOT NULL,
	`storage_key` text NOT NULL,
	`upload_state` text,
	`filename` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `files_owner` ON `files` (`owner_person_id`);--> statement-breakpoint
CREATE INDEX `files_status` ON `files` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `files_semester` ON `files` (`semester_id`);--> statement-breakpoint
CREATE TABLE `grade_snapshots` (
	`member_id` text PRIMARY KEY NOT NULL,
	`result` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `group_updates` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`week_of` text NOT NULL,
	`progress` text DEFAULT '' NOT NULL,
	`next_steps` text DEFAULT '' NOT NULL,
	`blockers` text DEFAULT '' NOT NULL,
	`contributions` text DEFAULT '' NOT NULL,
	`due_at` integer NOT NULL,
	`submitted_at` integer,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `onboarding_groups`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `update_week` ON `group_updates` (`group_id`,`week_of`);--> statement-breakpoint
CREATE TABLE `job_runs` (
	`job` text NOT NULL,
	`run_key` text NOT NULL,
	`at` integer NOT NULL,
	`ok` integer NOT NULL,
	`detail` text,
	PRIMARY KEY(`job`, `run_key`)
);
--> statement-breakpoint
CREATE INDEX `jobs_at` ON `job_runs` (`job`,`at`);--> statement-breakpoint
CREATE TABLE `makeup_forms` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`member_id` text NOT NULL,
	`reason` text NOT NULL,
	`breakout_response` text NOT NULL,
	`questions` text,
	`due_at` integer NOT NULL,
	`submitted_at` integer NOT NULL,
	`decision` text DEFAULT 'pending' NOT NULL,
	`decided_by` text,
	`decided_at` integer,
	`decision_note` text,
	FOREIGN KEY (`meeting_id`) REFERENCES `meetings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `makeup_once` ON `makeup_forms` (`meeting_id`,`member_id`);--> statement-breakpoint
CREATE INDEX `makeup_decision` ON `makeup_forms` (`decision`,`meeting_id`);--> statement-breakpoint
CREATE INDEX `makeup_member` ON `makeup_forms` (`member_id`);--> statement-breakpoint
CREATE TABLE `meetings` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text NOT NULL,
	`kind` text NOT NULL,
	`subteam_id` text,
	`exec_team_id` text,
	`title` text NOT NULL,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`location` text,
	`slides_url` text,
	`breakout_topic` text,
	`cancelled` integer DEFAULT false NOT NULL,
	`geo_lat` real,
	`geo_lng` real,
	`geo_radius_m` integer,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`exec_team_id`) REFERENCES `exec_teams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `meetings_time` ON `meetings` (`semester_id`,`starts_at`);--> statement-breakpoint
CREATE INDEX `meetings_subteam` ON `meetings` (`subteam_id`,`starts_at`);--> statement-breakpoint
CREATE INDEX `meetings_exec` ON `meetings` (`exec_team_id`,`starts_at`);--> statement-breakpoint
CREATE TABLE `member_roles` (
	`member_id` text NOT NULL,
	`role` text NOT NULL,
	`scope_id` text DEFAULT '' NOT NULL,
	PRIMARY KEY(`member_id`, `role`, `scope_id`),
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text NOT NULL,
	`person_id` text NOT NULL,
	`subteam_id` text,
	`exec_team_id` text,
	`course` text DEFAULT '3400' NOT NULL,
	`credits` integer,
	`title` text,
	`is_new` integer DEFAULT false NOT NULL,
	`joined_on` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`exec_team_id`) REFERENCES `exec_teams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `members_person` ON `members` (`semester_id`,`person_id`);--> statement-breakpoint
CREATE INDEX `members_subteam` ON `members` (`semester_id`,`subteam_id`);--> statement-breakpoint
CREATE INDEX `members_exec` ON `members` (`semester_id`,`exec_team_id`);--> statement-breakpoint
CREATE INDEX `members_by_person` ON `members` (`person_id`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`link` text,
	`dedupe_key` text NOT NULL,
	`read_at` integer,
	`at` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notify_once` ON `notifications` (`member_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `notify_unread` ON `notifications` (`member_id`,`read_at`,`at`);--> statement-breakpoint
CREATE TABLE `onboarding_group_members` (
	`project_id` text NOT NULL,
	`member_id` text NOT NULL,
	`group_id` text NOT NULL,
	PRIMARY KEY(`project_id`, `member_id`),
	FOREIGN KEY (`project_id`) REFERENCES `onboarding_projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`group_id`) REFERENCES `onboarding_groups`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `group_members` ON `onboarding_group_members` (`group_id`);--> statement-breakpoint
CREATE INDEX `group_by_member` ON `onboarding_group_members` (`member_id`);--> statement-breakpoint
CREATE TABLE `onboarding_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`presentation_at` integer,
	`present_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `onboarding_projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `groups_project` ON `onboarding_groups` (`project_id`,`present_order`);--> statement-breakpoint
CREATE TABLE `onboarding_phases` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`title` text NOT NULL,
	`brief` text DEFAULT '' NOT NULL,
	`due_at` integer NOT NULL,
	`sort` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `onboarding_projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `phases_project` ON `onboarding_phases` (`project_id`,`sort`);--> statement-breakpoint
CREATE TABLE `onboarding_projects` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text NOT NULL,
	`title` text NOT NULL,
	`brief` text DEFAULT '' NOT NULL,
	`published` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `onboarding_semester` ON `onboarding_projects` (`semester_id`);--> statement-breakpoint
CREATE TABLE `people` (
	`id` text PRIMARY KEY NOT NULL,
	`netid` text NOT NULL,
	`login_email` text NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `people_netid` ON `people` (`netid`);--> statement-breakpoint
CREATE UNIQUE INDEX `people_email` ON `people` (`login_email`);--> statement-breakpoint
CREATE TABLE `presentations` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`title` text NOT NULL,
	`kind` text NOT NULL,
	`given_on` text NOT NULL,
	`score` real,
	`logged_by` text NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `presentations_member` ON `presentations` (`member_id`);--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `rate_expiry` ON `rate_limits` (`expires_at`);--> statement-breakpoint
CREATE TABLE `reflection_responses` (
	`id` text PRIMARY KEY NOT NULL,
	`reflection_id` text NOT NULL,
	`member_id` text NOT NULL,
	`answers` text NOT NULL,
	`submitted_at` integer NOT NULL,
	FOREIGN KEY (`reflection_id`) REFERENCES `reflections`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `response_once` ON `reflection_responses` (`reflection_id`,`member_id`);--> statement-breakpoint
CREATE INDEX `response_member` ON `reflection_responses` (`member_id`);--> statement-breakpoint
CREATE TABLE `reflections` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`prompts` text NOT NULL,
	`due_at` integer NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reflection_kind` ON `reflections` (`semester_id`,`kind`);--> statement-breakpoint
CREATE TABLE `semesters` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`starts_on` text NOT NULL,
	`ends_on` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`is_demo` integer DEFAULT false NOT NULL,
	`settings` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `one_active_semester` ON `semesters` (`status`) WHERE status = 'active';--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`person_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`refreshed_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`view_semester_id` text,
	`demo_member_id` text,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `sessions_person` ON `sessions` (`person_id`);--> statement-breakpoint
CREATE INDEX `sessions_expiry` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`deliverable_id` text NOT NULL,
	`member_id` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`submitted_at` integer,
	`days_late` integer DEFAULT 0 NOT NULL,
	`late_override` integer,
	`override_note` text,
	`score` real,
	`feedback` text,
	`reviewed_by` text,
	`reviewed_at` integer,
	`present_order` integer,
	FOREIGN KEY (`deliverable_id`) REFERENCES `deliverables`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `submission_once` ON `submissions` (`deliverable_id`,`member_id`);--> statement-breakpoint
CREATE INDEX `submission_member` ON `submissions` (`member_id`);--> statement-breakpoint
CREATE INDEX `submission_status` ON `submissions` (`deliverable_id`,`status`);--> statement-breakpoint
CREATE TABLE `subteams` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subteams_slug` ON `subteams` (`semester_id`,`slug`);--> statement-breakpoint
CREATE TABLE `survey_statuses` (
	`survey_id` text NOT NULL,
	`member_id` text NOT NULL,
	`completed_at` integer NOT NULL,
	`recorded_by` text NOT NULL,
	PRIMARY KEY(`survey_id`, `member_id`),
	FOREIGN KEY (`survey_id`) REFERENCES `surveys`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `survey_member` ON `survey_statuses` (`member_id`);--> statement-breakpoint
CREATE TABLE `surveys` (
	`id` text PRIMARY KEY NOT NULL,
	`semester_id` text NOT NULL,
	`title` text NOT NULL,
	`url` text,
	`due_at` integer NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `surveys_due` ON `surveys` (`semester_id`,`due_at`);--> statement-breakpoint
CREATE TABLE `weekly_scores` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`week_of` text NOT NULL,
	`score` integer NOT NULL,
	`note` text,
	`scored_by` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `weekly_once` ON `weekly_scores` (`member_id`,`week_of`);--> statement-breakpoint
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
