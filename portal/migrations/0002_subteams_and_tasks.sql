CREATE TABLE `member_subteams` (
	`member_id` text NOT NULL,
	`subteam_id` text NOT NULL,
	PRIMARY KEY(`member_id`, `subteam_id`),
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `member_subteams_team` ON `member_subteams` (`subteam_id`);--> statement-breakpoint
CREATE TABLE `subteam_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`subteam_id` text NOT NULL,
	`member_id` text NOT NULL,
	`title` text NOT NULL,
	`due_at` integer,
	`completed_at` integer,
	`completed_by` text,
	`details` text,
	`assigned_by` text,
	`assigner_person_id` text,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `subteam_tasks_team` ON `subteam_tasks` (`subteam_id`,`due_at`);--> statement-breakpoint
CREATE INDEX `subteam_tasks_member` ON `subteam_tasks` (`member_id`);--> statement-breakpoint
ALTER TABLE `exec_tasks` ADD `details` text;--> statement-breakpoint
ALTER TABLE `exec_tasks` ADD `assigned_by` text;--> statement-breakpoint
ALTER TABLE `exec_tasks` ADD `assigner_person_id` text;