ALTER TABLE `shipments` ADD COLUMN `contains_returned_goods` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `is_returned_goods` integer;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `document_chapter98_hts_code` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `chapter98_hts_code` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `chapter98_validation_status` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `returned_goods_status` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `return_reason` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `original_export_date` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `return_date` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `country_of_export` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `returned_goods_evidence_json` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `chapter98_eligibility_status` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `chapter98_review_notes` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `chapter98_approval_method` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `chapter98_hts_edition` text;
--> statement-breakpoint
ALTER TABLE `products` ADD COLUMN `chapter98_mapping_json` text;
--> statement-breakpoint
CREATE INDEX `products_chapter98_hts_code_idx` ON `products` (`chapter98_hts_code`);
--> statement-breakpoint
CREATE INDEX `products_returned_goods_status_idx` ON `products` (`returned_goods_status`);
--> statement-breakpoint
CREATE TABLE `chapter98_classification_history` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`company_id` text,
	`regular_hts_code` text,
	`chapter98_hts_code` text,
	`validation_status` text,
	`eligibility_status` text,
	`approval_method` text,
	`edition_id` text,
	`edition_label` text,
	`mapping_json` text,
	`notes` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `chapter98_classification_history_product_idx` ON `chapter98_classification_history` (`product_id`);
--> statement-breakpoint
CREATE INDEX `chapter98_classification_history_company_idx` ON `chapter98_classification_history` (`company_id`);
--> statement-breakpoint
CREATE TABLE `chapter98_company_references` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`product_name` text NOT NULL,
	`normalized_product_name` text NOT NULL,
	`product_code` text,
	`regular_hts_code` text NOT NULL,
	`chapter98_hts_code` text NOT NULL,
	`edition_label` text,
	`decision` text NOT NULL,
	`rejection_reason` text,
	`evidence_json` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `chapter98_company_references_company_idx` ON `chapter98_company_references` (`company_id`);
