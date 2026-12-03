CREATE TABLE `document_extractions` (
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
	`invoice_total_minor` integer,
	`lines_json` text NOT NULL,
	`warnings_json` text NOT NULL,
	`errors_json` text NOT NULL,
	`missing_fields_json` text NOT NULL,
	`result_json` text NOT NULL,
	`raw_text_excerpt` text,
	`imported_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "document_extractions_status_check" CHECK("status" in ('pending', 'completed', 'failed', 'unsupported', 'imported')),
	CONSTRAINT "document_extractions_provider_check" CHECK("provider" in ('local_deterministic')),
	CONSTRAINT "document_extractions_format_check" CHECK("format" in ('pdf', 'csv', 'xlsx', 'xls', 'image', 'unknown'))
);
--> statement-breakpoint
CREATE INDEX `document_extractions_document_id_idx` ON `document_extractions` (`document_id`);
--> statement-breakpoint
CREATE INDEX `document_extractions_shipment_id_idx` ON `document_extractions` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX `document_extractions_status_idx` ON `document_extractions` (`status`);
--> statement-breakpoint
CREATE TABLE `products_new` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`sku` text NOT NULL,
	`description` text NOT NULL,
	`hts_code` text,
	`country_of_origin` text NOT NULL,
	`quantity` real NOT NULL,
	`unit_of_measure` text NOT NULL,
	`unit_price` integer NOT NULL,
	`gross_weight` real,
	`net_weight` real,
	`notes` text,
	`source_document_id` text,
	`source_extraction_id` text,
	`source_line_key` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`source_document_id`) REFERENCES `documents`(`id`) ON UPDATE cascade ON DELETE set null,
	FOREIGN KEY (`source_extraction_id`) REFERENCES `document_extractions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "products_quantity_nonnegative" CHECK("quantity" >= 0),
	CONSTRAINT "products_unit_price_nonnegative" CHECK("unit_price" >= 0),
	CONSTRAINT "products_gross_weight_nonnegative" CHECK("gross_weight" is null or "gross_weight" >= 0),
	CONSTRAINT "products_net_weight_nonnegative" CHECK("net_weight" is null or "net_weight" >= 0)
);
--> statement-breakpoint
INSERT INTO `products_new` (
	`id`,
	`shipment_id`,
	`sku`,
	`description`,
	`hts_code`,
	`country_of_origin`,
	`quantity`,
	`unit_of_measure`,
	`unit_price`,
	`gross_weight`,
	`net_weight`,
	`notes`,
	`created_at`,
	`updated_at`
)
SELECT
	`id`,
	`shipment_id`,
	`sku`,
	`description`,
	`hts_code`,
	`country_of_origin`,
	`quantity`,
	`unit_of_measure`,
	`unit_price`,
	`gross_weight`,
	`net_weight`,
	`notes`,
	`created_at`,
	`updated_at`
FROM `products`;
--> statement-breakpoint
DROP TABLE `products`;
--> statement-breakpoint
ALTER TABLE `products_new` RENAME TO `products`;
--> statement-breakpoint
CREATE UNIQUE INDEX `products_shipment_sku_uidx` ON `products` (`shipment_id`,`sku`);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_source_extraction_line_uidx` ON `products` (`source_extraction_id`,`source_line_key`);
--> statement-breakpoint
CREATE INDEX `products_shipment_id_idx` ON `products` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX `products_hts_code_idx` ON `products` (`hts_code`);
--> statement-breakpoint
CREATE INDEX `products_source_document_id_idx` ON `products` (`source_document_id`);
