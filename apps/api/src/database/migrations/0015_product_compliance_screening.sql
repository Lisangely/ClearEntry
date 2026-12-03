CREATE TABLE `product_material_profiles` (
	`product_id` text PRIMARY KEY NOT NULL,
	`material_composition` text,
	`contains_steel` integer,
	`contains_aluminum` integer,
	`contains_copper` integer,
	`contains_other_metal` integer,
	`steel_percentage` real,
	`aluminum_percentage` real,
	`copper_percentage` real,
	`material_composition_verified` integer DEFAULT false NOT NULL,
	`material_evidence_source` text,
	`metal_weight` real,
	`total_product_weight` real,
	`applicable_metal_value` real,
	`country_of_melt_and_pour` text,
	`country_of_smelt_and_cast` text,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "product_material_profiles_steel_pct" CHECK("steel_percentage" is null or ("steel_percentage" >= 0 and "steel_percentage" <= 100)),
	CONSTRAINT "product_material_profiles_aluminum_pct" CHECK("aluminum_percentage" is null or ("aluminum_percentage" >= 0 and "aluminum_percentage" <= 100)),
	CONSTRAINT "product_material_profiles_copper_pct" CHECK("copper_percentage" is null or ("copper_percentage" >= 0 and "copper_percentage" <= 100))
);
--> statement-breakpoint
CREATE TABLE `product_compliance_warnings` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`warning_type` text NOT NULL,
	`fingerprint` text NOT NULL,
	`title` text NOT NULL,
	`explanation` text NOT NULL,
	`evidence_type` text NOT NULL,
	`status` text DEFAULT 'potential' NOT NULL,
	`category` text,
	`metal_status` text,
	`fda_category` text,
	`usmca_status` text,
	`missing_information_json` text DEFAULT '[]' NOT NULL,
	`source_references_json` text DEFAULT '[]' NOT NULL,
	`details_json` text DEFAULT '{}' NOT NULL,
	`hts_code` text,
	`review_notes` text,
	`rule_version` text NOT NULL,
	`outdated` integer DEFAULT false NOT NULL,
	`generated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`resolved_at` integer,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "product_compliance_warnings_type_check" CHECK("warning_type" in ('metal_worksheet', 'fda_review', 'usmca_origin')),
	CONSTRAINT "product_compliance_warnings_evidence_check" CHECK("evidence_type" in ('explicit', 'inferred', 'verified_rule', 'manual')),
	CONSTRAINT "product_compliance_warnings_status_check" CHECK("status" in ('potential', 'requires_information', 'under_review', 'resolved', 'not_applicable'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `product_compliance_warnings_fingerprint_uidx` ON `product_compliance_warnings` (`product_id`,`warning_type`,`fingerprint`);
--> statement-breakpoint
CREATE INDEX `product_compliance_warnings_shipment_id_idx` ON `product_compliance_warnings` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX `product_compliance_warnings_product_id_idx` ON `product_compliance_warnings` (`product_id`);
--> statement-breakpoint
CREATE INDEX `product_compliance_warnings_type_idx` ON `product_compliance_warnings` (`warning_type`);
--> statement-breakpoint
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
	CONSTRAINT "documents_document_type_check" CHECK("document_type" in ('commercial_invoice', 'packing_list', 'bill_of_lading', 'air_waybill', 'certificate_of_origin', 'usmca_certificate_of_origin', 'metal_content_worksheet', 'fda_supporting_documentation', 'tax_certificate', 'purchase_order', 'other'))
);
--> statement-breakpoint
INSERT INTO `documents_new` (
	`id`,
	`shipment_id`,
	`document_type`,
	`original_filename`,
	`storage_key`,
	`mime_type`,
	`file_size`,
	`notes`,
	`uploaded_at`
)
SELECT
	`id`,
	`shipment_id`,
	`document_type`,
	`original_filename`,
	`storage_key`,
	`mime_type`,
	`file_size`,
	`notes`,
	`uploaded_at`
FROM `documents`;
--> statement-breakpoint
DROP TABLE `documents`;
--> statement-breakpoint
ALTER TABLE `documents_new` RENAME TO `documents`;
--> statement-breakpoint
CREATE UNIQUE INDEX `documents_storage_key_uidx` ON `documents` (`storage_key`);
--> statement-breakpoint
CREATE INDEX `documents_shipment_id_idx` ON `documents` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX `documents_document_type_idx` ON `documents` (`document_type`);
--> statement-breakpoint
CREATE INDEX `documents_shipment_type_idx` ON `documents` (`shipment_id`,`document_type`);
