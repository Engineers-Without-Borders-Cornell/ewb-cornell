CREATE TABLE `ticket_activity` (
	`id` text PRIMARY KEY NOT NULL,
	`ticket_id` text NOT NULL,
	`actor_name` text NOT NULL,
	`field` text NOT NULL,
	`from_text` text,
	`to_text` text,
	`at` integer NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ticket_activity_ticket` ON `ticket_activity` (`ticket_id`,`at`);--> statement-breakpoint
CREATE TABLE `ticket_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`ticket_id` text NOT NULL,
	`author_person_id` text,
	`author_name` text NOT NULL,
	`body` text NOT NULL,
	`at` integer NOT NULL,
	`edited_at` integer,
	`linear_id` text,
	FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ticket_comments_ticket` ON `ticket_comments` (`ticket_id`,`at`);--> statement-breakpoint
CREATE UNIQUE INDEX `ticket_comments_linear` ON `ticket_comments` (`ticket_id`,`linear_id`);--> statement-breakpoint
CREATE TABLE `ticket_cycles` (
	`id` text PRIMARY KEY NOT NULL,
	`subteam_id` text NOT NULL,
	`number` integer NOT NULL,
	`name` text,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`deliverable_id` text,
	`rolled_over_at` integer,
	`linear_id` text,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`deliverable_id`) REFERENCES `deliverables`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ticket_cycles_number` ON `ticket_cycles` (`subteam_id`,`number`);--> statement-breakpoint
CREATE INDEX `ticket_cycles_time` ON `ticket_cycles` (`subteam_id`,`starts_at`);--> statement-breakpoint
CREATE INDEX `ticket_cycles_end` ON `ticket_cycles` (`ends_at`,`rolled_over_at`);--> statement-breakpoint
CREATE INDEX `ticket_cycles_deliverable` ON `ticket_cycles` (`deliverable_id`);--> statement-breakpoint
CREATE TABLE `ticket_label_links` (
	`ticket_id` text NOT NULL,
	`label_id` text NOT NULL,
	PRIMARY KEY(`ticket_id`, `label_id`),
	FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`label_id`) REFERENCES `ticket_labels`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ticket_label_links_label` ON `ticket_label_links` (`label_id`);--> statement-breakpoint
CREATE TABLE `ticket_labels` (
	`id` text PRIMARY KEY NOT NULL,
	`subteam_id` text NOT NULL,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`linear_id` text,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ticket_labels_name` ON `ticket_labels` (`subteam_id`,`name`);--> statement-breakpoint
CREATE INDEX `ticket_labels_linear` ON `ticket_labels` (`linear_id`);--> statement-breakpoint
CREATE TABLE `ticket_links` (
	`id` text PRIMARY KEY NOT NULL,
	`ticket_id` text NOT NULL,
	`kind` text NOT NULL,
	`url` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`state` text,
	`at` integer NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ticket_links_once` ON `ticket_links` (`ticket_id`,`url`);--> statement-breakpoint
CREATE TABLE `ticket_milestones` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`target_date` text,
	`sort` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `ticket_projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ticket_milestones_project` ON `ticket_milestones` (`project_id`,`sort`);--> statement-breakpoint
CREATE TABLE `ticket_projects` (
	`id` text PRIMARY KEY NOT NULL,
	`subteam_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`lead_member_id` text,
	`start_date` text,
	`target_date` text,
	`sort` integer DEFAULT 0 NOT NULL,
	`linear_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lead_member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ticket_projects_team` ON `ticket_projects` (`subteam_id`,`sort`);--> statement-breakpoint
CREATE INDEX `ticket_projects_linear` ON `ticket_projects` (`linear_id`);--> statement-breakpoint
CREATE TABLE `ticket_relations` (
	`id` text PRIMARY KEY NOT NULL,
	`from_id` text NOT NULL,
	`to_id` text NOT NULL,
	`kind` text NOT NULL,
	FOREIGN KEY (`from_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ticket_relations_once` ON `ticket_relations` (`from_id`,`to_id`,`kind`);--> statement-breakpoint
CREATE INDEX `ticket_relations_to` ON `ticket_relations` (`to_id`);--> statement-breakpoint
CREATE TABLE `ticket_states` (
	`id` text PRIMARY KEY NOT NULL,
	`subteam_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`color` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`linear_id` text,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ticket_states_team` ON `ticket_states` (`subteam_id`,`sort`);--> statement-breakpoint
CREATE INDEX `ticket_states_linear` ON `ticket_states` (`linear_id`);--> statement-breakpoint
CREATE TABLE `ticket_teams` (
	`subteam_id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`replaces_deliverables` integer DEFAULT false NOT NULL,
	`cycle_weeks` integer DEFAULT 1 NOT NULL,
	`cycle_points` real DEFAULT 10 NOT NULL,
	`next_number` integer DEFAULT 1 NOT NULL,
	`linear_team_id` text,
	`linear_webhook_secret` text,
	`github_webhook_secret` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `ticket_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`subteam_id` text NOT NULL,
	`name` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`estimate` integer,
	`label_ids` text NOT NULL,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ticket_templates_team` ON `ticket_templates` (`subteam_id`);--> statement-breakpoint
CREATE TABLE `ticket_views` (
	`id` text PRIMARY KEY NOT NULL,
	`subteam_id` text NOT NULL,
	`owner_person_id` text,
	`name` text NOT NULL,
	`filters` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ticket_views_team` ON `ticket_views` (`subteam_id`,`sort`);--> statement-breakpoint
CREATE TABLE `tickets` (
	`id` text PRIMARY KEY NOT NULL,
	`subteam_id` text NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`state_id` text NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`assignee_member_id` text,
	`external_assignee` text,
	`creator_person_id` text,
	`creator_name` text NOT NULL,
	`estimate` integer,
	`due_date` text,
	`parent_id` text,
	`project_id` text,
	`milestone_id` text,
	`cycle_id` text,
	`sort_order` real DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`started_at` integer,
	`completed_at` integer,
	`canceled_at` integer,
	`archived_at` integer,
	`linear_id` text,
	`linear_url` text,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`state_id`) REFERENCES `ticket_states`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assignee_member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `ticket_projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`milestone_id`) REFERENCES `ticket_milestones`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cycle_id`) REFERENCES `ticket_cycles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tickets_number` ON `tickets` (`subteam_id`,`number`);--> statement-breakpoint
CREATE INDEX `tickets_state` ON `tickets` (`subteam_id`,`state_id`);--> statement-breakpoint
CREATE INDEX `tickets_assignee` ON `tickets` (`assignee_member_id`,`completed_at`);--> statement-breakpoint
CREATE INDEX `tickets_cycle` ON `tickets` (`cycle_id`);--> statement-breakpoint
CREATE INDEX `tickets_project` ON `tickets` (`project_id`);--> statement-breakpoint
CREATE INDEX `tickets_parent` ON `tickets` (`parent_id`);--> statement-breakpoint
CREATE INDEX `tickets_updated` ON `tickets` (`subteam_id`,`updated_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `tickets_linear` ON `tickets` (`subteam_id`,`linear_id`);