CREATE TABLE `profiles` (
	`person_id` text PRIMARY KEY NOT NULL,
	`cornell_id` text NOT NULL,
	`phone` text NOT NULL,
	`other_contact` text DEFAULT '' NOT NULL,
	`major` text NOT NULL,
	`grad_year` text NOT NULL,
	`birthday` text DEFAULT '' NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `semester_forms` (
	`member_id` text PRIMARY KEY NOT NULL,
	`answers` text NOT NULL,
	`submitted_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
