ALTER TABLE `hts_editions` ADD `revision_number` text;--> statement-breakpoint
ALTER TABLE `hts_editions` ADD `publication_date` text;--> statement-breakpoint
ALTER TABLE `hts_editions` ADD `source_filename` text;--> statement-breakpoint
ALTER TABLE `hts_editions` ADD `file_format` text;--> statement-breakpoint
ALTER TABLE `hts_editions` ADD `file_checksum` text;--> statement-breakpoint
ALTER TABLE `hts_editions` ADD `import_status` text DEFAULT 'completed' NOT NULL;--> statement-breakpoint
ALTER TABLE `hts_editions` ADD `is_active` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `hts_editions` ADD `rejected_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `hts_editions` ADD `warning_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `hts_editions` ADD `import_warnings_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
CREATE INDEX `hts_editions_checksum_idx` ON `hts_editions` (`file_checksum`);--> statement-breakpoint
CREATE INDEX `hts_editions_is_active_idx` ON `hts_editions` (`is_active`);--> statement-breakpoint
ALTER TABLE `hts_codes` ADD `parent_code` text;--> statement-breakpoint
ALTER TABLE `hts_codes` ADD `statistical_suffix` text;--> statement-breakpoint
ALTER TABLE `hts_codes` ADD `source_metadata` text;--> statement-breakpoint
CREATE INDEX `hts_codes_parent_code_idx` ON `hts_codes` (`parent_code`);--> statement-breakpoint
CREATE TABLE `duty_estimates` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`product_id` text NOT NULL,
	`hts_code` text NOT NULL,
	`hts_edition_id` text,
	`hts_edition_label` text,
	`origin_country` text NOT NULL,
	`customs_value` integer NOT NULL,
	`currency` text NOT NULL,
	`entry_date` text,
	`general_rate_raw` text,
	`rate_type` text NOT NULL,
	`base_duty_amount` integer,
	`additional_duty_amount` integer,
	`estimated_total_duty` integer,
	`calculation_status` text NOT NULL,
	`calculation_notes_json` text DEFAULT '[]' NOT NULL,
	`formula` text,
	`additional_duty_status` text DEFAULT 'incomplete' NOT NULL,
	`review_notes` text,
	`override_reason` text,
	`is_stale` integer DEFAULT false NOT NULL,
	`superseded_by_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`hts_edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "duty_estimates_rate_type_check" CHECK("rate_type" in ('ad_valorem', 'free', 'specific', 'compound', 'special_conditional', 'unsupported', 'missing')),
	CONSTRAINT "duty_estimates_status_check" CHECK("calculation_status" in ('not_calculated', 'ready_for_review', 'requires_additional_information', 'requires_additional_duty_review', 'partial_estimate', 'reviewed', 'approved_estimate', 'stale'))
);--> statement-breakpoint
CREATE INDEX `duty_estimates_shipment_id_idx` ON `duty_estimates` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `duty_estimates_product_id_idx` ON `duty_estimates` (`product_id`);--> statement-breakpoint
CREATE INDEX `duty_estimates_hts_edition_id_idx` ON `duty_estimates` (`hts_edition_id`);--> statement-breakpoint
CREATE INDEX `duty_estimates_status_idx` ON `duty_estimates` (`calculation_status`);
