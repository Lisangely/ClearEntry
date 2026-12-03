ALTER TABLE `hts_recommendation_runs` ADD `product_understanding_json` text;
--> statement-breakpoint
ALTER TABLE `hts_recommendation_runs` ADD `other_results_json` text DEFAULT '[]';
