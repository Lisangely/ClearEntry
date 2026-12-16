-- Additive: product codes + kit component linkage for client HTS references.
-- Preserves distinct Nylon Case / Lock Parts rows without assigning parent set HTS.
-- Does not rewrite products, approvals, or existing reference HTS values.

ALTER TABLE `client_hts_references` ADD `product_code` text;--> statement-breakpoint
ALTER TABLE `client_hts_references` ADD `normalized_product_code` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `client_hts_references` ADD `component_contents` text;--> statement-breakpoint
ALTER TABLE `client_hts_references` ADD `parent_product_code` text;--> statement-breakpoint
DROP INDEX IF EXISTS `client_hts_references_company_product_coo_hts_uidx`;--> statement-breakpoint
CREATE UNIQUE INDEX `client_hts_references_company_product_coo_code_hts_uidx` ON `client_hts_references` (`company_id`,`normalized_product_name`,`normalized_country_of_origin`,`normalized_product_code`,`normalized_reference_hts`);--> statement-breakpoint
CREATE INDEX `client_hts_references_company_product_code_idx` ON `client_hts_references` (`company_id`,`normalized_product_code`);
