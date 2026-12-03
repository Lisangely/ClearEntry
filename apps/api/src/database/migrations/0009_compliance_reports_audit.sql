CREATE TABLE `compliance_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`report_version` integer NOT NULL,
	`readiness_status` text NOT NULL,
	`content_checksum` text NOT NULL,
	`snapshot_json` text NOT NULL,
	`notes` text,
	`generated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "compliance_reports_readiness_check" CHECK("readiness_status" in ('complete_internal_review', 'pending_review', 'missing_information', 'unresolved_findings', 'calculation_incomplete'))
);--> statement-breakpoint
CREATE UNIQUE INDEX `compliance_reports_shipment_version_uidx` ON `compliance_reports` (`shipment_id`,`report_version`);--> statement-breakpoint
CREATE INDEX `compliance_reports_shipment_id_idx` ON `compliance_reports` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `compliance_reports_generated_at_idx` ON `compliance_reports` (`generated_at`);--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`shipment_id` text,
	`action` text NOT NULL,
	`summary` text NOT NULL,
	`actor_id` text,
	`previous_values_json` text,
	`new_values_json` text,
	`metadata_json` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE set null
);--> statement-breakpoint
CREATE INDEX `audit_events_shipment_id_idx` ON `audit_events` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `audit_events_entity_idx` ON `audit_events` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `audit_events_created_at_idx` ON `audit_events` (`created_at`);--> statement-breakpoint
CREATE INDEX `audit_events_action_idx` ON `audit_events` (`action`);
