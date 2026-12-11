CREATE TABLE `hts_classification_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer NOT NULL DEFAULT 0,
	`last_error` text,
	`force_reclassify` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `hts_classification_jobs_status_idx` ON `hts_classification_jobs` (`status`);
--> statement-breakpoint
CREATE INDEX `hts_classification_jobs_product_id_idx` ON `hts_classification_jobs` (`product_id`);
