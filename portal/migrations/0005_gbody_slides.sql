CREATE TABLE `deck_views` (
	`meeting_id` text NOT NULL,
	`member_id` text NOT NULL,
	`opened_at` integer NOT NULL,
	`last_at` integer NOT NULL,
	`seconds` text NOT NULL,
	PRIMARY KEY(`meeting_id`, `member_id`),
	FOREIGN KEY (`meeting_id`) REFERENCES `meetings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `deck_views_member` ON `deck_views` (`member_id`);--> statement-breakpoint
CREATE TABLE `decks` (
	`meeting_id` text PRIMARY KEY NOT NULL,
	`file_id` text NOT NULL,
	`source_url` text,
	`pages` integer NOT NULL,
	`ratio` real NOT NULL,
	`titles` text NOT NULL,
	`notes` text NOT NULL,
	`spot` text NOT NULL,
	`shared` integer DEFAULT true NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	FOREIGN KEY (`meeting_id`) REFERENCES `meetings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `makeup_forms` ADD `slides` text;