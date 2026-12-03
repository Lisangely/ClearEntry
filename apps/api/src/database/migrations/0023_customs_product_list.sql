PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `documents_new` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`document_type` text NOT NULL,
	`original_filename` text NOT NULL,
	`storage_key` text NOT NULL,
	`mime_type` text NOT NULL,
	`file_size` integer NOT NULL,
	`notes` text,
	`uploaded_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "documents_file_size_nonnegative" CHECK("file_size" >= 0),
	CONSTRAINT "documents_document_type_check" CHECK("document_type" in ('commercial_invoice', 'packing_list', 'customs_product_list', 'bill_of_lading', 'air_waybill', 'certificate_of_origin', 'usmca_certificate_of_origin', 'metal_content_worksheet', 'fda_supporting_documentation', 'tax_certificate', 'purchase_order', 'other'))
);--> statement-breakpoint
INSERT INTO `documents_new` (
	`id`, `shipment_id`, `document_type`, `original_filename`, `storage_key`, `mime_type`, `file_size`, `notes`, `uploaded_at`
)
SELECT
	`id`, `shipment_id`, `document_type`, `original_filename`, `storage_key`, `mime_type`, `file_size`, `notes`, `uploaded_at`
FROM `documents`;--> statement-breakpoint
DROP TABLE `documents`;--> statement-breakpoint
ALTER TABLE `documents_new` RENAME TO `documents`;--> statement-breakpoint
CREATE UNIQUE INDEX `documents_storage_key_uidx` ON `documents` (`storage_key`);--> statement-breakpoint
CREATE INDEX `documents_shipment_id_idx` ON `documents` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `documents_document_type_idx` ON `documents` (`document_type`);--> statement-breakpoint
CREATE INDEX `documents_shipment_type_idx` ON `documents` (`shipment_id`,`document_type`);--> statement-breakpoint
CREATE TABLE `document_extractions_new` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`status` text NOT NULL,
	`provider` text NOT NULL,
	`format` text NOT NULL,
	`extraction_kind` text DEFAULT 'commercial_invoice' NOT NULL,
	`invoice_number` text,
	`invoice_date` text,
	`supplier` text,
	`consignee` text,
	`currency` text,
	`country_of_origin` text,
	`invoice_total_minor` integer,
	`packing_list_number` text,
	`packing_list_date` text,
	`shipment_reference` text,
	`total_packages` real,
	`total_gross_weight` real,
	`total_net_weight` real,
	`weight_unit` text,
	`lines_json` text NOT NULL,
	`original_invoice_json` text NOT NULL,
	`original_packing_json` text,
	`transport_json` text,
	`original_transport_json` text,
	`job_id` text,
	`model_id` text,
	`detected_document_type` text,
	`confirmed_document_type` text,
	`detection_method` text,
	`detection_warnings_json` text DEFAULT '[]' NOT NULL,
	`processing_duration_ms` integer,
	`text_extraction_method` text,
	`warnings_json` text NOT NULL,
	`errors_json` text NOT NULL,
	`missing_fields_json` text NOT NULL,
	`result_json` text NOT NULL,
	`raw_text_excerpt` text,
	`manual_mappings_json` text DEFAULT '[]' NOT NULL,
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
	CONSTRAINT "document_extractions_provider_check" CHECK("provider" in ('local_deterministic', 'local_ocr', 'openai_compatible', 'mock_ai')),
	CONSTRAINT "document_extractions_format_check" CHECK("format" in ('pdf', 'csv', 'xlsx', 'xls', 'image', 'unknown')),
	CONSTRAINT "document_extractions_kind_check" CHECK("extraction_kind" in ('commercial_invoice', 'packing_list', 'customs_product_list', 'bill_of_lading', 'air_waybill', 'transport_document'))
);--> statement-breakpoint
INSERT INTO `document_extractions_new` (
	`id`, `document_id`, `shipment_id`, `status`, `provider`, `format`, `extraction_kind`,
	`invoice_number`, `invoice_date`, `supplier`, `consignee`, `currency`, `country_of_origin`, `invoice_total_minor`,
	`packing_list_number`, `packing_list_date`, `shipment_reference`, `total_packages`, `total_gross_weight`, `total_net_weight`, `weight_unit`,
	`lines_json`, `original_invoice_json`, `original_packing_json`, `transport_json`, `original_transport_json`,
	`job_id`, `model_id`, `detected_document_type`, `confirmed_document_type`, `detection_method`, `detection_warnings_json`,
	`processing_duration_ms`, `text_extraction_method`, `warnings_json`, `errors_json`, `missing_fields_json`, `result_json`,
	`raw_text_excerpt`, `manual_mappings_json`, `warnings_acknowledged`, `rejected_reason`, `imported_product_ids_json`,
	`imported_at`, `rejected_at`, `created_at`, `updated_at`
)
SELECT
	`id`, `document_id`, `shipment_id`, `status`, `provider`, `format`, `extraction_kind`,
	`invoice_number`, `invoice_date`, `supplier`, `consignee`, `currency`, `country_of_origin`, `invoice_total_minor`,
	`packing_list_number`, `packing_list_date`, `shipment_reference`, `total_packages`, `total_gross_weight`, `total_net_weight`, `weight_unit`,
	`lines_json`, `original_invoice_json`, `original_packing_json`, `transport_json`, `original_transport_json`,
	`job_id`, `model_id`, `detected_document_type`, `confirmed_document_type`, `detection_method`, `detection_warnings_json`,
	`processing_duration_ms`, `text_extraction_method`, `warnings_json`, `errors_json`, `missing_fields_json`, `result_json`,
	`raw_text_excerpt`, `manual_mappings_json`, `warnings_acknowledged`, `rejected_reason`, `imported_product_ids_json`,
	`imported_at`, `rejected_at`, `created_at`, `updated_at`
FROM `document_extractions`;--> statement-breakpoint
DROP TABLE `document_extractions`;--> statement-breakpoint
ALTER TABLE `document_extractions_new` RENAME TO `document_extractions`;--> statement-breakpoint
CREATE INDEX `document_extractions_document_id_idx` ON `document_extractions` (`document_id`);--> statement-breakpoint
CREATE INDEX `document_extractions_shipment_id_idx` ON `document_extractions` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `document_extractions_status_idx` ON `document_extractions` (`status`);--> statement-breakpoint
PRAGMA foreign_keys=ON;
