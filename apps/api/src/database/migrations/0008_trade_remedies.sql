CREATE TABLE `tariff_measures` (
	`id` text PRIMARY KEY NOT NULL,
	`measure_type` text NOT NULL,
	`official_identifier` text NOT NULL,
	`description` text NOT NULL,
	`country_scope` text,
	`hts_scope` text,
	`legal_conditions` text,
	`effective_from` text,
	`effective_to` text,
	`publication_date` text,
	`raw_rate_expression` text,
	`source_url` text NOT NULL,
	`source_document` text,
	`verified_at` integer,
	`data_status` text DEFAULT 'unverified' NOT NULL,
	`exclusion_notes` text,
	`cumulative_treatment` text DEFAULT 'unknown' NOT NULL,
	`content_checksum` text,
	`retrieved_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "tariff_measures_type_check" CHECK("measure_type" in ('chapter_99', 'section_301', 'section_232', 'other_additional')),
	CONSTRAINT "tariff_measures_data_status_check" CHECK("data_status" in ('current', 'historical', 'superseded', 'unverified')),
	CONSTRAINT "tariff_measures_cumulative_check" CHECK("cumulative_treatment" in ('unknown', 'cumulative', 'alternative', 'exception'))
);--> statement-breakpoint
CREATE UNIQUE INDEX `tariff_measures_identifier_type_uidx` ON `tariff_measures` (`official_identifier`,`measure_type`);--> statement-breakpoint
CREATE INDEX `tariff_measures_type_idx` ON `tariff_measures` (`measure_type`);--> statement-breakpoint
CREATE INDEX `tariff_measures_data_status_idx` ON `tariff_measures` (`data_status`);--> statement-breakpoint
CREATE TABLE `product_tariff_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`product_id` text NOT NULL,
	`tariff_measure_id` text NOT NULL,
	`applicability_status` text NOT NULL,
	`evidence_reference` text,
	`notes` text,
	`hts_code` text,
	`hts_edition_id` text,
	`origin_country` text,
	`entry_date` text,
	`review_version` integer DEFAULT 1 NOT NULL,
	`reviewed_at` integer,
	`is_stale` integer DEFAULT false NOT NULL,
	`superseded_by_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`tariff_measure_id`) REFERENCES `tariff_measures`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`hts_edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "product_tariff_reviews_status_check" CHECK("applicability_status" in ('potentially_applicable', 'applicable_verified', 'not_applicable_verified', 'requires_additional_information', 'requires_manual_review', 'reference_data_unavailable'))
);--> statement-breakpoint
CREATE INDEX `product_tariff_reviews_product_id_idx` ON `product_tariff_reviews` (`product_id`);--> statement-breakpoint
CREATE INDEX `product_tariff_reviews_shipment_id_idx` ON `product_tariff_reviews` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `product_tariff_reviews_measure_id_idx` ON `product_tariff_reviews` (`tariff_measure_id`);--> statement-breakpoint
CREATE TABLE `adcvd_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`case_number` text NOT NULL,
	`case_type` text NOT NULL,
	`country` text NOT NULL,
	`product_description` text NOT NULL,
	`scope_text` text NOT NULL,
	`order_status` text DEFAULT 'unknown' NOT NULL,
	`effective_date` text,
	`hts_references` text,
	`source_url` text NOT NULL,
	`source_document` text,
	`cash_deposit_notes` text,
	`content_checksum` text,
	`source_verified_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "adcvd_cases_type_check" CHECK("case_type" in ('AD', 'CVD', 'AD_CVD')),
	CONSTRAINT "adcvd_cases_order_status_check" CHECK("order_status" in ('investigation', 'order', 'administrative_review', 'revoked', 'unknown'))
);--> statement-breakpoint
CREATE UNIQUE INDEX `adcvd_cases_case_number_uidx` ON `adcvd_cases` (`case_number`);--> statement-breakpoint
CREATE INDEX `adcvd_cases_country_idx` ON `adcvd_cases` (`country`);--> statement-breakpoint
CREATE INDEX `adcvd_cases_type_idx` ON `adcvd_cases` (`case_type`);--> statement-breakpoint
CREATE TABLE `product_adcvd_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`adcvd_case_id` text NOT NULL,
	`producer` text,
	`exporter` text,
	`manufacturer` text,
	`scope_review_status` text NOT NULL,
	`review_notes` text,
	`supporting_evidence` text,
	`entry_date` text,
	`review_version` integer DEFAULT 1 NOT NULL,
	`reviewed_at` integer,
	`is_stale` integer DEFAULT false NOT NULL,
	`superseded_by_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`adcvd_case_id`) REFERENCES `adcvd_cases`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "product_adcvd_reviews_status_check" CHECK("scope_review_status" in ('not_started', 'potential_exposure', 'requires_manual_review', 'in_scope_confirmed', 'out_of_scope_confirmed', 'insufficient_information'))
);--> statement-breakpoint
CREATE INDEX `product_adcvd_reviews_product_id_idx` ON `product_adcvd_reviews` (`product_id`);--> statement-breakpoint
CREATE INDEX `product_adcvd_reviews_shipment_id_idx` ON `product_adcvd_reviews` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `product_adcvd_reviews_case_id_idx` ON `product_adcvd_reviews` (`adcvd_case_id`);
