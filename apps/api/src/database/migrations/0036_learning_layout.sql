CREATE TABLE `document_layout_fingerprints` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`document_kind` text NOT NULL,
	`fingerprint_hash` text NOT NULL,
	`mapping_json` text NOT NULL,
	`boundary_hints_json` text,
	`version` integer DEFAULT 1 NOT NULL,
	`trust_category` text DEFAULT 'observation' NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`source_extraction_id` text,
	`disabled_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_layout_fingerprints_company_kind_hash_uidx` ON `document_layout_fingerprints` (`company_id`,`document_kind`,`fingerprint_hash`);
--> statement-breakpoint
CREATE INDEX `document_layout_fingerprints_company_enabled_idx` ON `document_layout_fingerprints` (`company_id`,`enabled`);
--> statement-breakpoint
CREATE TABLE `learning_rejected_scopes` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`product_fingerprint` text NOT NULL,
	`rejected_hts_code` text NOT NULL,
	`normalized_rejected_hts` text NOT NULL,
	`confirmed_hts_code` text,
	`product_name` text,
	`source_event_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `learning_rejected_scopes_company_fp_hts_uidx` ON `learning_rejected_scopes` (`company_id`,`product_fingerprint`,`normalized_rejected_hts`);
--> statement-breakpoint
CREATE INDEX `learning_rejected_scopes_company_fp_idx` ON `learning_rejected_scopes` (`company_id`,`product_fingerprint`);
