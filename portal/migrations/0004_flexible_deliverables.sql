CREATE TABLE `deliverable_assignees` (
	`deliverable_id` text NOT NULL,
	`member_id` text NOT NULL,
	PRIMARY KEY(`deliverable_id`, `member_id`),
	FOREIGN KEY (`deliverable_id`) REFERENCES `deliverables`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `deliverable_assignees_member` ON `deliverable_assignees` (`member_id`);--> statement-breakpoint
ALTER TABLE `deliverables` ADD `audience` text DEFAULT 'subteam' NOT NULL;--> statement-breakpoint
ALTER TABLE `deliverables` ADD `checklist` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `deliverables` ADD `allow_done` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `deliverables` ADD `group_work` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `deliverables` ADD `carried_from` text;--> statement-breakpoint
ALTER TABLE `deliverables` ADD `created_by` text;--> statement-breakpoint
ALTER TABLE `submissions` ADD `checked` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `submissions` ADD `submitted_by` text;