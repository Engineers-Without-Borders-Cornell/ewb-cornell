CREATE TABLE `handover_notes` (
	`role_key` text PRIMARY KEY NOT NULL,
	`role_name` text NOT NULL,
	`does` text DEFAULT '' NOT NULL,
	`ongoing` text DEFAULT '' NOT NULL,
	`contacts` text DEFAULT '' NOT NULL,
	`places` text DEFAULT '' NOT NULL,
	`advice` text DEFAULT '' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL
);
