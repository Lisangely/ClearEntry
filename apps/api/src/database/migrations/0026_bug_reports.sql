CREATE TABLE `bug_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`page_url` text,
	`user_agent` text,
	`reporter_email` text,
	`reporter_user_id` text,
	`app_build_id` text,
	`status` text DEFAULT 'open' NOT NULL,
	`admin_notes` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "bug_reports_status_check" CHECK("status" in ('open', 'triaged', 'in_progress', 'resolved', 'wont_fix'))
);
--> statement-breakpoint
CREATE INDEX `bug_reports_status_idx` ON `bug_reports` (`status`);
--> statement-breakpoint
CREATE INDEX `bug_reports_created_at_idx` ON `bug_reports` (`created_at`);
