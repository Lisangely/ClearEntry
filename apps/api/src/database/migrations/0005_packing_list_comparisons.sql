ALTER TABLE `document_extractions` ADD `extraction_kind` text DEFAULT 'commercial_invoice' NOT NULL;--> statement-breakpoint
ALTER TABLE `document_extractions` ADD `packing_list_number` text;--> statement-breakpoint
ALTER TABLE `document_extractions` ADD `packing_list_date` text;--> statement-breakpoint
ALTER TABLE `document_extractions` ADD `shipment_reference` text;--> statement-breakpoint
ALTER TABLE `document_extractions` ADD `total_packages` real;--> statement-breakpoint
ALTER TABLE `document_extractions` ADD `total_gross_weight` real;--> statement-breakpoint
ALTER TABLE `document_extractions` ADD `total_net_weight` real;--> statement-breakpoint
ALTER TABLE `document_extractions` ADD `weight_unit` text;--> statement-breakpoint
ALTER TABLE `document_extractions` ADD `original_packing_json` text;--> statement-breakpoint
CREATE TABLE `document_comparisons` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`invoice_document_id` text NOT NULL,
	`packing_list_document_id` text NOT NULL,
	`invoice_extraction_id` text NOT NULL,
	`packing_list_extraction_id` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`summary_json` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`invoice_document_id`) REFERENCES `documents`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`packing_list_document_id`) REFERENCES `documents`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`invoice_extraction_id`) REFERENCES `document_extractions`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`packing_list_extraction_id`) REFERENCES `document_extractions`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "document_comparisons_status_check" CHECK("status" in ('active', 'outdated'))
);--> statement-breakpoint
CREATE INDEX `document_comparisons_shipment_id_idx` ON `document_comparisons` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `document_comparisons_pair_idx` ON `document_comparisons` (`invoice_document_id`,`packing_list_document_id`);--> statement-breakpoint
CREATE TABLE `document_comparison_results` (
	`id` text PRIMARY KEY NOT NULL,
	`comparison_id` text NOT NULL,
	`invoice_line_key` text,
	`packing_list_line_key` text,
	`sku` text,
	`product_label` text NOT NULL,
	`invoice_quantity` real,
	`packing_list_quantity` real,
	`quantity_difference` real,
	`invoice_unit_of_measure` text,
	`packing_list_unit_of_measure` text,
	`invoice_description` text,
	`packing_list_description` text,
	`invoice_country_of_origin` text,
	`packing_list_country_of_origin` text,
	`match_status` text NOT NULL,
	`discrepancy_codes_json` text DEFAULT '[]' NOT NULL,
	`details` text NOT NULL,
	`review_status` text DEFAULT 'open' NOT NULL,
	`review_notes` text,
	`reviewed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`comparison_id`) REFERENCES `document_comparisons`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "document_comparison_results_match_status_check" CHECK("match_status" in ('matched', 'mismatch', 'missing', 'unexpected', 'requires_review', 'not_comparable')),
	CONSTRAINT "document_comparison_results_review_status_check" CHECK("review_status" in ('open', 'reviewed', 'resolved'))
);--> statement-breakpoint
CREATE INDEX `document_comparison_results_comparison_id_idx` ON `document_comparison_results` (`comparison_id`);--> statement-breakpoint
CREATE INDEX `document_comparison_results_match_status_idx` ON `document_comparison_results` (`match_status`);
