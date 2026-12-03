CREATE TABLE `document_extractions_new` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`status` text NOT NULL,
	`provider` text NOT NULL,
	`format` text NOT NULL,
	`invoice_number` text,
	`invoice_date` text,
	`supplier` text,
	`consignee` text,
	`currency` text,
	`country_of_origin` text,
	`invoice_total_minor` integer,
	`lines_json` text NOT NULL,
	`original_invoice_json` text NOT NULL,
	`warnings_json` text NOT NULL,
	`errors_json` text NOT NULL,
	`missing_fields_json` text NOT NULL,
	`result_json` text NOT NULL,
	`raw_text_excerpt` text,
	`warnings_acknowledged` integer DEFAULT false NOT NULL,
	`rejected_reason` text,
	`imported_product_ids_json` text DEFAULT '[]' NOT NULL,
	`imported_at` integer,
	`rejected_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "document_extractions_status_check" CHECK("status" in ('pending', 'extracting', 'ready_for_review', 'in_review', 'approved', 'rejected', 'failed', 'unsupported')),
	CONSTRAINT "document_extractions_provider_check" CHECK("provider" in ('local_deterministic')),
	CONSTRAINT "document_extractions_format_check" CHECK("format" in ('pdf', 'csv', 'xlsx', 'xls', 'image', 'unknown'))
);
--> statement-breakpoint
INSERT INTO `document_extractions_new` (
	`id`,
	`document_id`,
	`shipment_id`,
	`status`,
	`provider`,
	`format`,
	`invoice_number`,
	`invoice_date`,
	`supplier`,
	`consignee`,
	`currency`,
	`country_of_origin`,
	`invoice_total_minor`,
	`lines_json`,
	`original_invoice_json`,
	`warnings_json`,
	`errors_json`,
	`missing_fields_json`,
	`result_json`,
	`raw_text_excerpt`,
	`warnings_acknowledged`,
	`rejected_reason`,
	`imported_product_ids_json`,
	`imported_at`,
	`rejected_at`,
	`created_at`,
	`updated_at`
)
SELECT
	`id`,
	`document_id`,
	`shipment_id`,
	CASE
		WHEN `status` = 'completed' THEN 'ready_for_review'
		WHEN `status` = 'imported' THEN 'approved'
		ELSE `status`
	END,
	`provider`,
	`format`,
	`invoice_number`,
	`invoice_date`,
	`supplier`,
	`consignee`,
	`currency`,
	NULL,
	`invoice_total_minor`,
	`lines_json`,
	json_object(
		'invoiceNumber', `invoice_number`,
		'invoiceDate', `invoice_date`,
		'supplier', `supplier`,
		'consignee', `consignee`,
		'currency', `currency`,
		'countryOfOrigin', NULL,
		'invoiceTotal', CASE WHEN `invoice_total_minor` IS NULL THEN NULL ELSE (`invoice_total_minor` / 100.0) END,
		'lines', json(`lines_json`)
	),
	`warnings_json`,
	`errors_json`,
	`missing_fields_json`,
	`result_json`,
	`raw_text_excerpt`,
	0,
	NULL,
	'[]',
	`imported_at`,
	NULL,
	`created_at`,
	`updated_at`
FROM `document_extractions`;
--> statement-breakpoint
DROP TABLE `document_extractions`;
--> statement-breakpoint
ALTER TABLE `document_extractions_new` RENAME TO `document_extractions`;
--> statement-breakpoint
CREATE INDEX `document_extractions_document_id_idx` ON `document_extractions` (`document_id`);
--> statement-breakpoint
CREATE INDEX `document_extractions_shipment_id_idx` ON `document_extractions` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX `document_extractions_status_idx` ON `document_extractions` (`status`);
