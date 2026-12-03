ALTER TABLE `document_ocr_pages` ADD `page_width` integer;--> statement-breakpoint
ALTER TABLE `document_ocr_pages` ADD `page_height` integer;--> statement-breakpoint
ALTER TABLE `document_ocr_pages` ADD `mean_confidence` real;--> statement-breakpoint
ALTER TABLE `document_ocr_pages` ADD `has_spatial_data` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `document_ocr_pages` ADD `segments_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `document_ocr_pages` ADD `preprocess_applied_json` text DEFAULT '[]' NOT NULL;
