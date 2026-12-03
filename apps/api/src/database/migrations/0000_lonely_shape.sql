CREATE TABLE `companies` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`code` text NOT NULL,
	`contact_name` text,
	`contact_email` text,
	`phone` text,
	`address` text,
	`city` text,
	`state` text,
	`country` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "companies_status_check" CHECK("companies"."status" in ('active', 'inactive', 'archived'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `companies_code_uidx` ON `companies` (`code`);--> statement-breakpoint
CREATE INDEX `companies_status_idx` ON `companies` (`status`);--> statement-breakpoint
CREATE INDEX `companies_name_idx` ON `companies` (`name`);--> statement-breakpoint
CREATE TABLE `shipments` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`reference` text NOT NULL,
	`description` text,
	`origin_country` text NOT NULL,
	`destination_country` text NOT NULL,
	`supplier` text,
	`consignee` text,
	`transportation_mode` text NOT NULL,
	`bill_of_lading_number` text,
	`container_number` text,
	`estimated_departure` integer,
	`estimated_arrival` integer,
	`currency` text DEFAULT 'USD' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE cascade ON DELETE restrict,
	CONSTRAINT "shipments_status_check" CHECK("shipments"."status" in ('draft', 'in_transit', 'under_review', 'cleared', 'closed', 'cancelled')),
	CONSTRAINT "shipments_transportation_mode_check" CHECK("shipments"."transportation_mode" in ('ocean', 'air', 'truck', 'rail', 'other')),
	CONSTRAINT "shipments_currency_check" CHECK(length("shipments"."currency") = 3)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shipments_reference_uidx` ON `shipments` (`reference`);--> statement-breakpoint
CREATE INDEX `shipments_company_id_idx` ON `shipments` (`company_id`);--> statement-breakpoint
CREATE INDEX `shipments_status_idx` ON `shipments` (`status`);--> statement-breakpoint
CREATE INDEX `shipments_company_status_idx` ON `shipments` (`company_id`,`status`);--> statement-breakpoint
CREATE TABLE `products` (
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
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "products_quantity_nonnegative" CHECK("products"."quantity" >= 0),
	CONSTRAINT "products_unit_price_nonnegative" CHECK("products"."unit_price" >= 0),
	CONSTRAINT "products_gross_weight_nonnegative" CHECK("products"."gross_weight" is null or "products"."gross_weight" >= 0),
	CONSTRAINT "products_net_weight_nonnegative" CHECK("products"."net_weight" is null or "products"."net_weight" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_shipment_sku_uidx` ON `products` (`shipment_id`,`sku`);--> statement-breakpoint
CREATE INDEX `products_shipment_id_idx` ON `products` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `products_hts_code_idx` ON `products` (`hts_code`);--> statement-breakpoint
CREATE TABLE `documents` (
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
	CONSTRAINT "documents_file_size_nonnegative" CHECK("documents"."file_size" >= 0),
	CONSTRAINT "documents_document_type_check" CHECK("documents"."document_type" in ('commercial_invoice', 'packing_list', 'bill_of_lading', 'arrival_notice', 'certificate_of_origin', 'other'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `documents_storage_key_uidx` ON `documents` (`storage_key`);--> statement-breakpoint
CREATE INDEX `documents_shipment_id_idx` ON `documents` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `documents_document_type_idx` ON `documents` (`document_type`);--> statement-breakpoint
CREATE INDEX `documents_shipment_type_idx` ON `documents` (`shipment_id`,`document_type`);
