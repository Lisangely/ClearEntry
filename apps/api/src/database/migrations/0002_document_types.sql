UPDATE documents SET document_type = 'other' WHERE document_type = 'arrival_notice';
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
	CONSTRAINT "documents_document_type_check" CHECK("document_type" in ('commercial_invoice', 'packing_list', 'bill_of_lading', 'air_waybill', 'certificate_of_origin', 'purchase_order', 'other'))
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
