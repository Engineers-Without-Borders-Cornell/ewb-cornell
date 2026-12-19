CREATE TABLE `progress_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`subteam_id` text NOT NULL,
	`week_of` text NOT NULL,
	`written_by` text DEFAULT '' NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`did` text DEFAULT '' NOT NULL,
	`went_well` text DEFAULT '' NOT NULL,
	`difficult` text DEFAULT '' NOT NULL,
	`decisions` text DEFAULT '' NOT NULL,
	`next_actions` text DEFAULT '' NOT NULL,
	`looking_ahead` text DEFAULT '' NOT NULL,
	`submitted_at` integer,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `progress_week` ON `progress_entries` (`subteam_id`,`week_of`);--> statement-breakpoint
CREATE TABLE `project_snapshots` (
	`subteam_id` text PRIMARY KEY NOT NULL,
	`project` text DEFAULT '' NOT NULL,
	`partners` text DEFAULT '' NOT NULL,
	`goal` text DEFAULT '' NOT NULL,
	`phase` text DEFAULT '' NOT NULL,
	`mentor` text DEFAULT '' NOT NULL,
	`milestone` text DEFAULT '' NOT NULL,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`subteam_id`) REFERENCES `subteams`(`id`) ON UPDATE no action ON DELETE no action
);
