UPDATE shipments SET status = 'in_progress' WHERE status = 'in_transit';
--> statement-breakpoint
UPDATE shipments SET status = 'completed' WHERE status IN ('cleared', 'closed');
--> statement-breakpoint
CREATE TABLE `shipments_new` (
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
	CONSTRAINT "shipments_status_check" CHECK("status" in ('draft', 'in_progress', 'under_review', 'completed', 'cancelled')),
	CONSTRAINT "shipments_transportation_mode_check" CHECK("transportation_mode" in ('ocean', 'air', 'truck', 'rail', 'other')),
	CONSTRAINT "shipments_currency_check" CHECK(length("currency") = 3)
);
--> statement-breakpoint
INSERT INTO `shipments_new` (
	`id`,
	`company_id`,
	`reference`,
	`description`,
	`origin_country`,
	`destination_country`,
	`supplier`,
	`consignee`,
	`transportation_mode`,
	`bill_of_lading_number`,
	`container_number`,
	`estimated_departure`,
	`estimated_arrival`,
	`currency`,
	`status`,
	`created_at`,
	`updated_at`
)
SELECT
	`id`,
	`company_id`,
	`reference`,
	`description`,
	`origin_country`,
	`destination_country`,
	`supplier`,
	`consignee`,
	`transportation_mode`,
	`bill_of_lading_number`,
	`container_number`,
	`estimated_departure`,
	`estimated_arrival`,
	`currency`,
	`status`,
	`created_at`,
	`updated_at`
FROM `shipments`;
--> statement-breakpoint
DROP TABLE `shipments`;
--> statement-breakpoint
ALTER TABLE `shipments_new` RENAME TO `shipments`;
--> statement-breakpoint
CREATE UNIQUE INDEX `shipments_reference_uidx` ON `shipments` (`reference`);
--> statement-breakpoint
CREATE INDEX `shipments_company_id_idx` ON `shipments` (`company_id`);
--> statement-breakpoint
CREATE INDEX `shipments_status_idx` ON `shipments` (`status`);
--> statement-breakpoint
CREATE INDEX `shipments_company_status_idx` ON `shipments` (`company_id`,`status`);
