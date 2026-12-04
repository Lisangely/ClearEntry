CREATE TABLE `hts_assigned_code_validations_new` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`submitted_hts_code` text NOT NULL,
	`normalized_submitted_code` text,
	`official_description` text,
	`hierarchy_path` text,
	`status` text NOT NULL,
	`explanation` text NOT NULL,
	`supporting_evidence_json` text DEFAULT '[]' NOT NULL,
	`conflicting_characteristics_json` text DEFAULT '[]' NOT NULL,
	`missing_information_json` text DEFAULT '[]' NOT NULL,
	`official_sources_json` text DEFAULT '[]' NOT NULL,
	`code_kind` text,
	`exists_in_edition` integer DEFAULT false NOT NULL,
	`is_complete_statistical` integer DEFAULT false NOT NULL,
	`alternatives_json` text DEFAULT '[]' NOT NULL,
	`document_hts_code` text,
	`hts_edition_id` text,
	`hts_edition_label` text,
	`import_date` text,
	`algorithm_version` text NOT NULL,
	`decision` text DEFAULT 'pending' NOT NULL,
	`decision_notes` text,
	`selected_alternative_code` text,
	`validated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`hts_edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "hts_assigned_code_validations_status_check" CHECK("status" in ('appears_appropriate', 'plausible_review_required', 'potential_mismatch', 'invalid_not_found', 'outdated_code', 'insufficient_information', 'manual_review_required', 'not_yet_validated')),
	CONSTRAINT "hts_assigned_code_validations_decision_check" CHECK("decision" in ('keep_existing', 'select_alternative', 'request_more_information', 'manual_review', 'pending'))
);--> statement-breakpoint
INSERT INTO `hts_assigned_code_validations_new` SELECT * FROM `hts_assigned_code_validations`;--> statement-breakpoint
DROP TABLE `hts_assigned_code_validations`;--> statement-breakpoint
ALTER TABLE `hts_assigned_code_validations_new` RENAME TO `hts_assigned_code_validations`;--> statement-breakpoint
CREATE UNIQUE INDEX `hts_assigned_code_validations_product_uidx` ON `hts_assigned_code_validations` (`product_id`);--> statement-breakpoint
CREATE INDEX `hts_assigned_code_validations_product_id_idx` ON `hts_assigned_code_validations` (`product_id`);--> statement-breakpoint
CREATE INDEX `hts_assigned_code_validations_shipment_id_idx` ON `hts_assigned_code_validations` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `hts_assigned_code_validations_status_idx` ON `hts_assigned_code_validations` (`status`);
