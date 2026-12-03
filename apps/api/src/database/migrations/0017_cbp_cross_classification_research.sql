CREATE TABLE `cbp_rulings` (
	`id` text PRIMARY KEY NOT NULL,
	`ruling_number` text NOT NULL,
	`normalized_ruling_number` text NOT NULL,
	`ruling_date` text,
	`official_url` text,
	`product_description` text NOT NULL,
	`product_type` text,
	`materials` text,
	`intended_use` text,
	`technical_characteristics` text,
	`hts_code` text,
	`reasoning` text,
	`legal_references` text,
	`status` text DEFAULT 'unknown_status' NOT NULL,
	`status_notes` text,
	`last_verified_at` integer,
	`source_mode` text DEFAULT 'manual' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "cbp_rulings_status_check" CHECK("status" in ('active_no_superseding_identified', 'modified', 'revoked', 'superseded', 'historical_requires_verification', 'unknown_status')),
	CONSTRAINT "cbp_rulings_source_mode_check" CHECK("source_mode" in ('manual', 'automated_disabled', 'automated'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cbp_rulings_normalized_uidx` ON `cbp_rulings` (`normalized_ruling_number`);
--> statement-breakpoint
CREATE INDEX `cbp_rulings_hts_code_idx` ON `cbp_rulings` (`hts_code`);
--> statement-breakpoint
CREATE INDEX `cbp_rulings_status_idx` ON `cbp_rulings` (`status`);
--> statement-breakpoint
CREATE TABLE `cbp_ruling_relationships` (
	`id` text PRIMARY KEY NOT NULL,
	`ruling_id` text NOT NULL,
	`related_ruling_id` text,
	`related_ruling_number` text NOT NULL,
	`relationship_type` text NOT NULL,
	`source_reference` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`ruling_id`) REFERENCES `cbp_rulings`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`related_ruling_id`) REFERENCES `cbp_rulings`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "cbp_ruling_relationships_type_check" CHECK("relationship_type" in ('modifies', 'modified_by', 'revokes', 'revoked_by', 'supersedes', 'superseded_by', 'related'))
);
--> statement-breakpoint
CREATE INDEX `cbp_ruling_relationships_ruling_id_idx` ON `cbp_ruling_relationships` (`ruling_id`);
--> statement-breakpoint
CREATE TABLE `product_classification_profiles` (
	`product_id` text PRIMARY KEY NOT NULL,
	`product_type` text,
	`primary_function` text,
	`intended_use` text,
	`material` text,
	`construction` text,
	`composition` text,
	`capacity` text,
	`dimensions` text,
	`weight` text,
	`technical_specs` text,
	`power_rating` text,
	`is_complete_unit` integer,
	`article_role` text,
	`verified_attributes_json` text DEFAULT '[]' NOT NULL,
	`notes` text,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "product_classification_profiles_role_check" CHECK("article_role" is null or "article_role" in ('complete_article', 'part', 'accessory', 'unknown'))
);
--> statement-breakpoint
CREATE TABLE `classification_evidence` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`recommendation_run_id` text,
	`evidence_type` text NOT NULL,
	`source_reference` text,
	`supporting_facts_json` text DEFAULT '[]' NOT NULL,
	`conflicting_facts_json` text DEFAULT '[]' NOT NULL,
	`review_status` text DEFAULT 'suggested' NOT NULL,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`recommendation_run_id`) REFERENCES `hts_recommendation_runs`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "classification_evidence_type_check" CHECK("evidence_type" in ('hts_hierarchy', 'legal_note', 'gri_consideration', 'cbp_ruling', 'product_attribute', 'user_note')),
	CONSTRAINT "classification_evidence_review_check" CHECK("review_status" in ('suggested', 'accepted', 'rejected', 'needs_review'))
);
--> statement-breakpoint
CREATE INDEX `classification_evidence_product_id_idx` ON `classification_evidence` (`product_id`);
--> statement-breakpoint
CREATE INDEX `classification_evidence_run_id_idx` ON `classification_evidence` (`recommendation_run_id`);
--> statement-breakpoint
CREATE TABLE `hts_legal_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`hts_edition_id` text,
	`note_type` text NOT NULL,
	`chapter_or_section` text,
	`note_reference` text,
	`official_text` text,
	`source_reference` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "hts_legal_notes_type_check" CHECK("note_type" in ('section_note', 'chapter_note', 'subheading_note', 'additional_us_note', 'general_note'))
);
--> statement-breakpoint
CREATE INDEX `hts_legal_notes_edition_idx` ON `hts_legal_notes` (`hts_edition_id`);
--> statement-breakpoint
CREATE INDEX `hts_legal_notes_chapter_idx` ON `hts_legal_notes` (`chapter_or_section`);
