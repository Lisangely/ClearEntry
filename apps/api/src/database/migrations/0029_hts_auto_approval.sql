CREATE TABLE `hts_auto_approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`original_hts_code` text,
	`recommended_hts_code` text,
	`alternative_hts_code` text,
	`validation_status` text NOT NULL,
	`approval_method` text,
	`approved_at` integer,
	`confidence` real,
	`ranking` integer,
	`edition_id` text,
	`edition_label` text,
	`explanation` text NOT NULL,
	`evidence_json` text NOT NULL DEFAULT '[]',
	`recommendation_run_id` text,
	`manual_approval_preserved` integer NOT NULL DEFAULT 0,
	`overridden` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `hts_auto_approvals_product_uidx` ON `hts_auto_approvals` (`product_id`);--> statement-breakpoint
CREATE INDEX `hts_auto_approvals_shipment_id_idx` ON `hts_auto_approvals` (`shipment_id`);--> statement-breakpoint
CREATE TABLE `hts_auto_approval_history` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`event_type` text NOT NULL,
	`previous_status` text,
	`new_status` text,
	`snapshot_json` text NOT NULL DEFAULT '{}',
	`created_at` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `hts_auto_approval_history_product_id_idx` ON `hts_auto_approval_history` (`product_id`);
