CREATE TABLE `hts_recommendation_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`hts_edition_id` text,
	`search_query` text NOT NULL,
	`input_attributes_json` text DEFAULT '{}' NOT NULL,
	`algorithm_version` text NOT NULL,
	`status` text DEFAULT 'completed' NOT NULL,
	`questions_json` text DEFAULT '[]' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`hts_edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `hts_recommendation_runs_product_id_idx` ON `hts_recommendation_runs` (`product_id`);
--> statement-breakpoint
CREATE INDEX `hts_recommendation_runs_shipment_id_idx` ON `hts_recommendation_runs` (`shipment_id`);
--> statement-breakpoint
CREATE TABLE `hts_recommendation_candidates` (
	`id` text PRIMARY KEY NOT NULL,
	`recommendation_run_id` text NOT NULL,
	`hts_entry_id` text NOT NULL,
	`search_relevance_score` real NOT NULL,
	`candidate_label` text NOT NULL,
	`matching_attributes_json` text DEFAULT '[]' NOT NULL,
	`missing_attributes_json` text DEFAULT '[]' NOT NULL,
	`conflict_flags_json` text DEFAULT '[]' NOT NULL,
	`recommendation_reason` text NOT NULL,
	`review_status` text DEFAULT 'suggested' NOT NULL,
	`hierarchical_description` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`recommendation_run_id`) REFERENCES `hts_recommendation_runs`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`hts_entry_id`) REFERENCES `hts_codes`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `hts_recommendation_candidates_run_id_idx` ON `hts_recommendation_candidates` (`recommendation_run_id`);
--> statement-breakpoint
CREATE TABLE `product_classification_attributes` (
	`product_id` text PRIMARY KEY NOT NULL,
	`attributes_json` text DEFAULT '{}' NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade
);
