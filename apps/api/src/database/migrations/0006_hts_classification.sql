CREATE TABLE `hts_editions` (
	`id` text PRIMARY KEY NOT NULL,
	`edition_label` text NOT NULL,
	`source` text NOT NULL,
	`source_url` text,
	`effective_from` text,
	`effective_to` text,
	`imported_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`code_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);--> statement-breakpoint
CREATE INDEX `hts_editions_imported_at_idx` ON `hts_editions` (`imported_at`);--> statement-breakpoint
CREATE TABLE `hts_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`edition_id` text NOT NULL,
	`hts_code` text NOT NULL,
	`normalized_code` text NOT NULL,
	`description` text NOT NULL,
	`indent` integer,
	`classification_level` text NOT NULL,
	`unit_of_quantity` text,
	`general_rate` text,
	`special_rate` text,
	`column_2_rate` text,
	`quota_quantity` text,
	`additional_duties` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "hts_codes_level_check" CHECK("classification_level" in ('chapter', 'heading', 'subheading', 'tariff_line', 'statistical', 'other'))
);--> statement-breakpoint
CREATE UNIQUE INDEX `hts_codes_edition_normalized_uidx` ON `hts_codes` (`edition_id`,`normalized_code`);--> statement-breakpoint
CREATE INDEX `hts_codes_edition_id_idx` ON `hts_codes` (`edition_id`);--> statement-breakpoint
CREATE INDEX `hts_codes_hts_code_idx` ON `hts_codes` (`hts_code`);--> statement-breakpoint
CREATE INDEX `hts_codes_normalized_code_idx` ON `hts_codes` (`normalized_code`);--> statement-breakpoint
CREATE TABLE `hts_classification_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`original_hts_code` text,
	`selected_hts_code` text,
	`validation_status` text NOT NULL,
	`review_status` text DEFAULT 'draft' NOT NULL,
	`review_notes` text,
	`flagged_for_additional_review` integer DEFAULT false NOT NULL,
	`reference_edition_id` text,
	`reference_edition_label` text,
	`confirmed_at` integer,
	`reviewer_identifier` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`reference_edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "hts_classification_reviews_validation_check" CHECK("validation_status" in ('valid_reference_code', 'invalid_format', 'code_not_found', 'missing_hts_code', 'needs_classification_review', 'reference_data_unavailable')),
	CONSTRAINT "hts_classification_reviews_status_check" CHECK("review_status" in ('draft', 'flagged', 'confirmed'))
);--> statement-breakpoint
CREATE INDEX `hts_classification_reviews_product_id_idx` ON `hts_classification_reviews` (`product_id`);--> statement-breakpoint
CREATE INDEX `hts_classification_reviews_shipment_id_idx` ON `hts_classification_reviews` (`shipment_id`);
