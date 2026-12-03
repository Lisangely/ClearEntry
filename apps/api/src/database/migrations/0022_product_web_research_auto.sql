CREATE TABLE `product_web_research_auto_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`trigger` text NOT NULL,
	`query_fingerprint` text,
	`research_cache_id` text,
	`enriched_profile_id` text,
	`message` text,
	`started_at` integer,
	`completed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`research_cache_id`) REFERENCES `product_web_research_cache`(`id`) ON UPDATE cascade ON DELETE set null,
	FOREIGN KEY (`enriched_profile_id`) REFERENCES `product_enriched_profiles`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "product_web_research_auto_runs_status_check" CHECK("status" in ('pending', 'researching', 'completed', 'needs_review', 'failed', 'not_configured', 'skipped'))
);
--> statement-breakpoint
CREATE INDEX `product_web_research_auto_runs_product_id_idx` ON `product_web_research_auto_runs` (`product_id`);
--> statement-breakpoint
CREATE INDEX `product_web_research_auto_runs_status_idx` ON `product_web_research_auto_runs` (`status`);
--> statement-breakpoint
CREATE INDEX `product_web_research_auto_runs_fingerprint_idx` ON `product_web_research_auto_runs` (`query_fingerprint`);
