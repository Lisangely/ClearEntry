CREATE TABLE `client_hts_references` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`product_name` text NOT NULL,
	`normalized_product_name` text NOT NULL,
	`country_of_origin` text,
	`normalized_country_of_origin` text,
	`reference_hts_code` text NOT NULL,
	`normalized_reference_hts` text NOT NULL,
	`document_hts_code` text,
	`modified_hts_code` text,
	`declarations_needed` text,
	`source_label` text,
	`source_row_number` integer,
	`has_internal_conflict` integer NOT NULL DEFAULT 0,
	`legally_verified` integer NOT NULL DEFAULT 0,
	`notes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE cascade ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `client_hts_references_company_product_coo_hts_uidx` ON `client_hts_references` (`company_id`,`normalized_product_name`,`normalized_country_of_origin`,`normalized_reference_hts`);--> statement-breakpoint
CREATE INDEX `client_hts_references_company_id_idx` ON `client_hts_references` (`company_id`);--> statement-breakpoint
CREATE INDEX `client_hts_references_company_product_idx` ON `client_hts_references` (`company_id`,`normalized_product_name`);--> statement-breakpoint
ALTER TABLE `shipments` ADD `docket_number` text;
