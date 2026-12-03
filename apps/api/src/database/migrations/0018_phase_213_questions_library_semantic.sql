CREATE TABLE `classification_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`recommendation_run_id` text,
	`question` text NOT NULL,
	`attribute_key` text NOT NULL,
	`explanation` text NOT NULL,
	`related_candidate_codes_json` text DEFAULT '[]' NOT NULL,
	`answer_options_json` text DEFAULT '[]' NOT NULL,
	`allow_free_text` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`recommendation_run_id`) REFERENCES `hts_recommendation_runs`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "classification_questions_status_check" CHECK("status" in ('pending', 'answered', 'skipped', 'outdated'))
);
--> statement-breakpoint
CREATE INDEX `classification_questions_product_id_idx` ON `classification_questions` (`product_id`);
--> statement-breakpoint
CREATE INDEX `classification_questions_run_id_idx` ON `classification_questions` (`recommendation_run_id`);
--> statement-breakpoint
CREATE TABLE `classification_answers` (
	`id` text PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL,
	`product_id` text NOT NULL,
	`answer_value` text NOT NULL,
	`answer_source` text DEFAULT 'user' NOT NULL,
	`answered_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `classification_questions`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "classification_answers_source_check" CHECK("answer_source" in ('user', 'imported_document', 'system_inferred'))
);
--> statement-breakpoint
CREATE INDEX `classification_answers_question_id_idx` ON `classification_answers` (`question_id`);
--> statement-breakpoint
CREATE INDEX `classification_answers_product_id_idx` ON `classification_answers` (`product_id`);
--> statement-breakpoint
CREATE TABLE `verified_classifications` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`product_id` text,
	`original_description` text NOT NULL,
	`normalized_description` text NOT NULL,
	`product_fingerprint` text NOT NULL,
	`manufacturer` text,
	`manufacturer_part_number` text,
	`sku` text,
	`material` text,
	`primary_function` text,
	`intended_use` text,
	`technical_characteristics` text,
	`confirmed_hts_code` text NOT NULL,
	`hts_edition_id` text,
	`classification_explanation` text,
	`supporting_evidence_json` text DEFAULT '[]' NOT NULL,
	`cbp_ruling_references_json` text DEFAULT '[]' NOT NULL,
	`reviewer_identifier` text,
	`verification_status` text DEFAULT 'current_edition_reviewed' NOT NULL,
	`verified_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE set null,
	FOREIGN KEY (`hts_edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "verified_classifications_status_check" CHECK("verification_status" in ('current_edition_reviewed', 'new_edition_review_required', 'code_changed', 'code_no_longer_present', 'historical_classification', 'marked_for_revalidation'))
);
--> statement-breakpoint
CREATE INDEX `verified_classifications_company_id_idx` ON `verified_classifications` (`company_id`);
--> statement-breakpoint
CREATE INDEX `verified_classifications_hts_code_idx` ON `verified_classifications` (`confirmed_hts_code`);
--> statement-breakpoint
CREATE INDEX `verified_classifications_fingerprint_idx` ON `verified_classifications` (`product_fingerprint`);
--> statement-breakpoint
CREATE INDEX `verified_classifications_sku_idx` ON `verified_classifications` (`sku`);
--> statement-breakpoint
CREATE TABLE `verified_classification_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`verified_classification_id` text NOT NULL,
	`version` integer NOT NULL,
	`snapshot_json` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`verified_classification_id`) REFERENCES `verified_classifications`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `verified_classification_versions_parent_idx` ON `verified_classification_versions` (`verified_classification_id`);
--> statement-breakpoint
CREATE TABLE `semantic_search_index_metadata` (
	`id` text PRIMARY KEY NOT NULL,
	`source_type` text NOT NULL,
	`source_record_id` text NOT NULL,
	`model_version` text NOT NULL,
	`index_version` text NOT NULL,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`indexed_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "semantic_search_index_source_check" CHECK("source_type" in ('hts_code', 'verified_classification', 'cbp_ruling'))
);
--> statement-breakpoint
CREATE INDEX `semantic_search_index_source_idx` ON `semantic_search_index_metadata` (`source_type`, `source_record_id`);
--> statement-breakpoint
CREATE VIRTUAL TABLE IF NOT EXISTS `hts_codes_fts` USING fts5(
	hts_code_id UNINDEXED,
	hts_code,
	description,
	hierarchical_text,
	normalized_code UNINDEXED,
	edition_id UNINDEXED
);
