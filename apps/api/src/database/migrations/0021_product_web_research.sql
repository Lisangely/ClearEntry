CREATE TABLE `product_web_research_cache` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text,
	`query_fingerprint` text NOT NULL,
	`provider` text NOT NULL,
	`query_text` text NOT NULL,
	`request_json` text DEFAULT '{}' NOT NULL,
	`response_json` text DEFAULT '{}' NOT NULL,
	`interpretation_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'completed' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "product_web_research_cache_status_check" CHECK("status" in ('completed', 'failed', 'unavailable'))
);
--> statement-breakpoint
CREATE INDEX `product_web_research_cache_fingerprint_idx` ON `product_web_research_cache` (`query_fingerprint`);
--> statement-breakpoint
CREATE INDEX `product_web_research_cache_product_id_idx` ON `product_web_research_cache` (`product_id`);
--> statement-breakpoint
CREATE TABLE `product_enriched_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`research_cache_id` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`product_type` text,
	`primary_function` text,
	`intended_use` text,
	`material` text,
	`components` text,
	`technical_characteristics` text,
	`product_category` text,
	`confirmed_facts_json` text DEFAULT '[]' NOT NULL,
	`accepted_source_urls_json` text DEFAULT '[]' NOT NULL,
	`caveats_json` text DEFAULT '[]' NOT NULL,
	`original_description_snapshot` text,
	`confirmed_at` integer,
	`rejected_at` integer,
	`rejection_reason` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`research_cache_id`) REFERENCES `product_web_research_cache`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "product_enriched_profiles_status_check" CHECK("status" in ('draft', 'confirmed', 'rejected'))
);
--> statement-breakpoint
CREATE INDEX `product_enriched_profiles_product_id_idx` ON `product_enriched_profiles` (`product_id`);
--> statement-breakpoint
CREATE TABLE `product_web_research_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`day_key` text NOT NULL,
	`request_count` integer DEFAULT 0 NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `product_web_research_usage_day_uidx` ON `product_web_research_usage` (`day_key`);
