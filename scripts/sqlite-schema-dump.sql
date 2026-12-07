-- table: adcvd_cases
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
);

-- table: audit_events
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
);

-- table: cbp_ruling_relationships
CREATE TABLE `cbp_ruling_relationships` (
	`id` text PRIMARY KEY NOT NULL,
	`ruling_id` text NOT NULL,
	`related_ruling_id` text,
	`related_ruling_number` text NOT NULL,
	`relationship_type` text NOT NULL,
	`source_reference` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`ruling_id`) REFERENCES `cbp_rulings`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`related_ruling_id`) REFERENCES `cbp_rulings`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "cbp_ruling_relationships_type_check" CHECK("relationship_type" in ('modifies', 'modified_by', 'revokes', 'revoked_by', 'supersedes', 'superseded_by', 'related'))
);

-- table: cbp_rulings
CREATE TABLE `cbp_rulings` (
	`id` text PRIMARY KEY NOT NULL,
	`ruling_number` text NOT NULL,
	`normalized_ruling_number` text NOT NULL,
	`ruling_date` text,
	`official_url` text,
	`product_description` text NOT NULL,
	`product_type` text,
	`materials` text,
	`intended_use` text,
	`technical_characteristics` text,
	`hts_code` text,
	`reasoning` text,
	`legal_references` text,
	`status` text DEFAULT 'unknown_status' NOT NULL,
	`status_notes` text,
	`last_verified_at` integer,
	`source_mode` text DEFAULT 'manual' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "cbp_rulings_status_check" CHECK("status" in ('active_no_superseding_identified', 'modified', 'revoked', 'superseded', 'historical_requires_verification', 'unknown_status')),
	CONSTRAINT "cbp_rulings_source_mode_check" CHECK("source_mode" in ('manual', 'automated_disabled', 'automated'))
);

-- table: classification_answers
CREATE TABLE `classification_answers` (
	`id` text PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL,
	`product_id` text NOT NULL,
	`answer_value` text NOT NULL,
	`answer_source` text DEFAULT 'user' NOT NULL,
	`answered_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `classification_questions`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "classification_answers_source_check" CHECK("answer_source" in ('user', 'imported_document', 'system_inferred'))
);

-- table: classification_evidence
CREATE TABLE `classification_evidence` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`recommendation_run_id` text,
	`evidence_type` text NOT NULL,
	`source_reference` text,
	`supporting_facts_json` text DEFAULT '[]' NOT NULL,
	`conflicting_facts_json` text DEFAULT '[]' NOT NULL,
	`review_status` text DEFAULT 'suggested' NOT NULL,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`recommendation_run_id`) REFERENCES `hts_recommendation_runs`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "classification_evidence_type_check" CHECK("evidence_type" in ('hts_hierarchy', 'legal_note', 'gri_consideration', 'cbp_ruling', 'product_attribute', 'user_note')),
	CONSTRAINT "classification_evidence_review_check" CHECK("review_status" in ('suggested', 'accepted', 'rejected', 'needs_review'))
);

-- table: classification_questions
CREATE TABLE `classification_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`recommendation_run_id` text,
	`question` text NOT NULL,
	`attribute_key` text NOT NULL,
	`explanation` text NOT NULL,
	`related_candidate_codes_json` text DEFAULT '[]' NOT NULL,
	`answer_options_json` text DEFAULT '[]' NOT NULL,
	`allow_free_text` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`recommendation_run_id`) REFERENCES `hts_recommendation_runs`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "classification_questions_status_check" CHECK("status" in ('pending', 'answered', 'skipped', 'outdated'))
);

-- table: companies
CREATE TABLE `companies` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`code` text NOT NULL,
	`contact_name` text,
	`contact_email` text,
	`phone` text,
	`address` text,
	`city` text,
	`state` text,
	`country` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "companies_status_check" CHECK("companies"."status" in ('active', 'inactive', 'archived'))
);

-- table: compliance_reports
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
);

-- table: document_comparison_results
CREATE TABLE `document_comparison_results` (
	`id` text PRIMARY KEY NOT NULL,
	`comparison_id` text NOT NULL,
	`invoice_line_key` text,
	`packing_list_line_key` text,
	`sku` text,
	`product_label` text NOT NULL,
	`invoice_quantity` real,
	`packing_list_quantity` real,
	`quantity_difference` real,
	`invoice_unit_of_measure` text,
	`packing_list_unit_of_measure` text,
	`invoice_description` text,
	`packing_list_description` text,
	`invoice_country_of_origin` text,
	`packing_list_country_of_origin` text,
	`match_status` text NOT NULL,
	`discrepancy_codes_json` text DEFAULT '[]' NOT NULL,
	`details` text NOT NULL,
	`review_status` text DEFAULT 'open' NOT NULL,
	`review_notes` text,
	`reviewed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`comparison_id`) REFERENCES `document_comparisons`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "document_comparison_results_match_status_check" CHECK("match_status" in ('matched', 'mismatch', 'missing', 'unexpected', 'requires_review', 'not_comparable')),
	CONSTRAINT "document_comparison_results_review_status_check" CHECK("review_status" in ('open', 'reviewed', 'resolved'))
);

-- table: document_comparisons
CREATE TABLE `document_comparisons` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`invoice_document_id` text NOT NULL,
	`packing_list_document_id` text NOT NULL,
	`invoice_extraction_id` text NOT NULL,
	`packing_list_extraction_id` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`summary_json` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`invoice_document_id`) REFERENCES `documents`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`packing_list_document_id`) REFERENCES `documents`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`invoice_extraction_id`) REFERENCES `document_extractions`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`packing_list_extraction_id`) REFERENCES `document_extractions`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "document_comparisons_status_check" CHECK("status" in ('active', 'outdated'))
);

-- table: document_extractions
CREATE TABLE "document_extractions" (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`status` text NOT NULL,
	`provider` text NOT NULL,
	`format` text NOT NULL,
	`extraction_kind` text DEFAULT 'commercial_invoice' NOT NULL,
	`invoice_number` text,
	`invoice_date` text,
	`supplier` text,
	`consignee` text,
	`currency` text,
	`country_of_origin` text,
	`invoice_total_minor` integer,
	`packing_list_number` text,
	`packing_list_date` text,
	`shipment_reference` text,
	`total_packages` real,
	`total_gross_weight` real,
	`total_net_weight` real,
	`weight_unit` text,
	`lines_json` text NOT NULL,
	`original_invoice_json` text NOT NULL,
	`original_packing_json` text,
	`transport_json` text,
	`original_transport_json` text,
	`job_id` text,
	`model_id` text,
	`detected_document_type` text,
	`confirmed_document_type` text,
	`detection_method` text,
	`detection_warnings_json` text DEFAULT '[]' NOT NULL,
	`processing_duration_ms` integer,
	`text_extraction_method` text,
	`warnings_json` text NOT NULL,
	`errors_json` text NOT NULL,
	`missing_fields_json` text NOT NULL,
	`result_json` text NOT NULL,
	`raw_text_excerpt` text,
	`manual_mappings_json` text DEFAULT '[]' NOT NULL,
	`warnings_acknowledged` integer DEFAULT false NOT NULL,
	`rejected_reason` text,
	`imported_product_ids_json` text DEFAULT '[]' NOT NULL,
	`imported_at` integer,
	`rejected_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "document_extractions_status_check" CHECK("status" in ('pending', 'extracting', 'ready_for_review', 'in_review', 'approved', 'rejected', 'failed', 'unsupported')),
	CONSTRAINT "document_extractions_provider_check" CHECK("provider" in ('local_deterministic', 'local_ocr', 'openai_compatible', 'mock_ai')),
	CONSTRAINT "document_extractions_format_check" CHECK("format" in ('pdf', 'csv', 'xlsx', 'xls', 'image', 'unknown')),
	CONSTRAINT "document_extractions_kind_check" CHECK("extraction_kind" in ('commercial_invoice', 'packing_list', 'customs_product_list', 'bill_of_lading', 'air_waybill', 'transport_document'))
);

-- table: document_ocr_pages
CREATE TABLE `document_ocr_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`extraction_id` text,
	`job_id` text,
	`page_number` integer NOT NULL,
	`extraction_method` text NOT NULL,
	`extracted_text` text,
	`processing_status` text NOT NULL,
	`warnings_json` text DEFAULT '[]' NOT NULL,
	`processed_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL, `page_width` integer, `page_height` integer, `mean_confidence` real, `has_spatial_data` integer DEFAULT false NOT NULL, `segments_json` text DEFAULT '[]' NOT NULL, `preprocess_applied_json` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`extraction_id`) REFERENCES `document_extractions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "document_ocr_pages_method_check" CHECK("extraction_method" in ('pdf_text', 'local_ocr', 'skipped', 'failed')),
	CONSTRAINT "document_ocr_pages_status_check" CHECK("processing_status" in ('completed', 'partial', 'failed', 'skipped'))
);

-- table: documents
CREATE TABLE "documents" (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`document_type` text NOT NULL,
	`original_filename` text NOT NULL,
	`storage_key` text NOT NULL,
	`mime_type` text NOT NULL,
	`file_size` integer NOT NULL,
	`notes` text,
	`uploaded_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "documents_file_size_nonnegative" CHECK("file_size" >= 0),
	CONSTRAINT "documents_document_type_check" CHECK("document_type" in ('commercial_invoice', 'packing_list', 'customs_product_list', 'bill_of_lading', 'air_waybill', 'certificate_of_origin', 'usmca_certificate_of_origin', 'metal_content_worksheet', 'fda_supporting_documentation', 'tax_certificate', 'purchase_order', 'other'))
);

-- table: duty_estimates
CREATE TABLE `duty_estimates` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`product_id` text NOT NULL,
	`hts_code` text NOT NULL,
	`hts_edition_id` text,
	`hts_edition_label` text,
	`origin_country` text NOT NULL,
	`customs_value` integer NOT NULL,
	`currency` text NOT NULL,
	`entry_date` text,
	`general_rate_raw` text,
	`rate_type` text NOT NULL,
	`base_duty_amount` integer,
	`additional_duty_amount` integer,
	`estimated_total_duty` integer,
	`calculation_status` text NOT NULL,
	`calculation_notes_json` text DEFAULT '[]' NOT NULL,
	`formula` text,
	`additional_duty_status` text DEFAULT 'incomplete' NOT NULL,
	`review_notes` text,
	`override_reason` text,
	`is_stale` integer DEFAULT false NOT NULL,
	`superseded_by_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`hts_edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "duty_estimates_rate_type_check" CHECK("rate_type" in ('ad_valorem', 'free', 'specific', 'compound', 'special_conditional', 'unsupported', 'missing')),
	CONSTRAINT "duty_estimates_status_check" CHECK("calculation_status" in ('not_calculated', 'ready_for_review', 'requires_additional_information', 'requires_additional_duty_review', 'partial_estimate', 'reviewed', 'approved_estimate', 'stale'))
);

-- table: extraction_jobs
CREATE TABLE `extraction_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`status` text NOT NULL,
	`provider` text,
	`model` text,
	`document_type` text NOT NULL,
	`detection_method` text NOT NULL,
	`detection_warnings_json` text DEFAULT '[]' NOT NULL,
	`progress_label` text DEFAULT 'Pending' NOT NULL,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 2 NOT NULL,
	`error_message` text,
	`extraction_id` text,
	`preprocessing_json` text,
	`usage_json` text,
	`force` integer DEFAULT false NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`extraction_id`) REFERENCES `document_extractions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "extraction_jobs_status_check" CHECK("status" in ('pending', 'preparing', 'extracting_text', 'ai_processing', 'validating', 'completed', 'partial', 'failed', 'cancelled'))
);

-- table: hts_assigned_code_validations
CREATE TABLE `hts_assigned_code_validations` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`submitted_hts_code` text NOT NULL,
	`normalized_submitted_code` text,
	`official_description` text,
	`hierarchy_path` text,
	`status` text NOT NULL,
	`explanation` text NOT NULL,
	`supporting_evidence_json` text DEFAULT '[]' NOT NULL,
	`conflicting_characteristics_json` text DEFAULT '[]' NOT NULL,
	`missing_information_json` text DEFAULT '[]' NOT NULL,
	`official_sources_json` text DEFAULT '[]' NOT NULL,
	`code_kind` text,
	`exists_in_edition` integer DEFAULT false NOT NULL,
	`is_complete_statistical` integer DEFAULT false NOT NULL,
	`alternatives_json` text DEFAULT '[]' NOT NULL,
	`document_hts_code` text,
	`hts_edition_id` text,
	`hts_edition_label` text,
	`import_date` text,
	`algorithm_version` text NOT NULL,
	`decision` text DEFAULT 'pending' NOT NULL,
	`decision_notes` text,
	`selected_alternative_code` text,
	`validated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`hts_edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "hts_assigned_code_validations_status_check" CHECK("status" in ('plausible_review_required', 'potential_mismatch', 'invalid_not_found', 'outdated_code', 'insufficient_information', 'manual_review_required', 'not_yet_validated')),
	CONSTRAINT "hts_assigned_code_validations_decision_check" CHECK("decision" in ('keep_existing', 'select_alternative', 'request_more_information', 'manual_review', 'pending'))
);

-- table: hts_classification_reviews
CREATE TABLE `hts_classification_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`original_hts_code` text,
	`selected_hts_code` text,
	`validation_status` text NOT NULL,
	`review_status` text DEFAULT 'draft' NOT NULL,
	`review_notes` text,
	`flagged_for_additional_review` integer DEFAULT false NOT NULL,
	`reference_edition_id` text,
	`reference_edition_label` text,
	`confirmed_at` integer,
	`reviewer_identifier` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`reference_edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "hts_classification_reviews_validation_check" CHECK("validation_status" in ('valid_reference_code', 'invalid_format', 'code_not_found', 'missing_hts_code', 'needs_classification_review', 'reference_data_unavailable')),
	CONSTRAINT "hts_classification_reviews_status_check" CHECK("review_status" in ('draft', 'flagged', 'confirmed'))
);

-- table: hts_codes
CREATE TABLE `hts_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`edition_id` text NOT NULL,
	`hts_code` text NOT NULL,
	`normalized_code` text NOT NULL,
	`description` text NOT NULL,
	`indent` integer,
	`classification_level` text NOT NULL,
	`unit_of_quantity` text,
	`general_rate` text,
	`special_rate` text,
	`column_2_rate` text,
	`quota_quantity` text,
	`additional_duties` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL, `parent_code` text, `statistical_suffix` text, `source_metadata` text,
	FOREIGN KEY (`edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "hts_codes_level_check" CHECK("classification_level" in ('chapter', 'heading', 'subheading', 'tariff_line', 'statistical', 'other'))
);

-- table: hts_codes_fts
CREATE VIRTUAL TABLE `hts_codes_fts` USING fts5(
	hts_code_id UNINDEXED,
	hts_code,
	description,
	hierarchical_text,
	normalized_code UNINDEXED,
	edition_id UNINDEXED
);

-- table: hts_codes_fts_config
CREATE TABLE 'hts_codes_fts_config'(k PRIMARY KEY, v) WITHOUT ROWID;

-- table: hts_codes_fts_content
CREATE TABLE 'hts_codes_fts_content'(id INTEGER PRIMARY KEY, c0, c1, c2, c3, c4, c5);

-- table: hts_codes_fts_data
CREATE TABLE 'hts_codes_fts_data'(id INTEGER PRIMARY KEY, block BLOB);

-- table: hts_codes_fts_docsize
CREATE TABLE 'hts_codes_fts_docsize'(id INTEGER PRIMARY KEY, sz BLOB);

-- table: hts_codes_fts_idx
CREATE TABLE 'hts_codes_fts_idx'(segid, term, pgno, PRIMARY KEY(segid, term)) WITHOUT ROWID;

-- table: hts_editions
CREATE TABLE `hts_editions` (
	`id` text PRIMARY KEY NOT NULL,
	`edition_label` text NOT NULL,
	`source` text NOT NULL,
	`source_url` text,
	`effective_from` text,
	`effective_to` text,
	`imported_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`code_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
, `revision_number` text, `publication_date` text, `source_filename` text, `file_format` text, `file_checksum` text, `import_status` text DEFAULT 'completed' NOT NULL, `is_active` integer DEFAULT false NOT NULL, `rejected_count` integer DEFAULT 0 NOT NULL, `warning_count` integer DEFAULT 0 NOT NULL, `import_warnings_json` text DEFAULT '[]' NOT NULL);

-- table: hts_legal_notes
CREATE TABLE `hts_legal_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`hts_edition_id` text,
	`note_type` text NOT NULL,
	`chapter_or_section` text,
	`note_reference` text,
	`official_text` text,
	`source_reference` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "hts_legal_notes_type_check" CHECK("note_type" in ('section_note', 'chapter_note', 'subheading_note', 'additional_us_note', 'general_note'))
);

-- table: hts_recommendation_candidates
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

-- table: hts_recommendation_runs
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
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL, `product_understanding_json` text, `other_results_json` text DEFAULT '[]',
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`hts_edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE set null
);

-- table: product_adcvd_reviews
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
);

-- table: product_classification_attributes
CREATE TABLE `product_classification_attributes` (
	`product_id` text PRIMARY KEY NOT NULL,
	`attributes_json` text DEFAULT '{}' NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade
);

-- table: product_classification_profiles
CREATE TABLE `product_classification_profiles` (
	`product_id` text PRIMARY KEY NOT NULL,
	`product_type` text,
	`primary_function` text,
	`intended_use` text,
	`material` text,
	`construction` text,
	`composition` text,
	`capacity` text,
	`dimensions` text,
	`weight` text,
	`technical_specs` text,
	`power_rating` text,
	`is_complete_unit` integer,
	`article_role` text,
	`verified_attributes_json` text DEFAULT '[]' NOT NULL,
	`notes` text,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "product_classification_profiles_role_check" CHECK("article_role" is null or "article_role" in ('complete_article', 'part', 'accessory', 'unknown'))
);

-- table: product_compliance_warnings
CREATE TABLE `product_compliance_warnings` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`warning_type` text NOT NULL,
	`fingerprint` text NOT NULL,
	`title` text NOT NULL,
	`explanation` text NOT NULL,
	`evidence_type` text NOT NULL,
	`status` text DEFAULT 'potential' NOT NULL,
	`category` text,
	`metal_status` text,
	`fda_category` text,
	`usmca_status` text,
	`missing_information_json` text DEFAULT '[]' NOT NULL,
	`source_references_json` text DEFAULT '[]' NOT NULL,
	`details_json` text DEFAULT '{}' NOT NULL,
	`hts_code` text,
	`review_notes` text,
	`rule_version` text NOT NULL,
	`outdated` integer DEFAULT false NOT NULL,
	`generated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`resolved_at` integer,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "product_compliance_warnings_type_check" CHECK("warning_type" in ('metal_worksheet', 'fda_review', 'usmca_origin')),
	CONSTRAINT "product_compliance_warnings_evidence_check" CHECK("evidence_type" in ('explicit', 'inferred', 'verified_rule', 'manual')),
	CONSTRAINT "product_compliance_warnings_status_check" CHECK("status" in ('potential', 'requires_information', 'under_review', 'resolved', 'not_applicable'))
);

-- table: product_enriched_profiles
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

-- table: product_material_profiles
CREATE TABLE `product_material_profiles` (
	`product_id` text PRIMARY KEY NOT NULL,
	`material_composition` text,
	`contains_steel` integer,
	`contains_aluminum` integer,
	`contains_copper` integer,
	`contains_other_metal` integer,
	`steel_percentage` real,
	`aluminum_percentage` real,
	`copper_percentage` real,
	`material_composition_verified` integer DEFAULT false NOT NULL,
	`material_evidence_source` text,
	`metal_weight` real,
	`total_product_weight` real,
	`applicable_metal_value` real,
	`country_of_melt_and_pour` text,
	`country_of_smelt_and_cast` text,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "product_material_profiles_steel_pct" CHECK("steel_percentage" is null or ("steel_percentage" >= 0 and "steel_percentage" <= 100)),
	CONSTRAINT "product_material_profiles_aluminum_pct" CHECK("aluminum_percentage" is null or ("aluminum_percentage" >= 0 and "aluminum_percentage" <= 100)),
	CONSTRAINT "product_material_profiles_copper_pct" CHECK("copper_percentage" is null or ("copper_percentage" >= 0 and "copper_percentage" <= 100))
);

-- table: product_tariff_reviews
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
);

-- table: product_web_research_auto_runs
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

-- table: product_web_research_cache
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

-- table: product_web_research_usage
CREATE TABLE `product_web_research_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`day_key` text NOT NULL,
	`request_count` integer DEFAULT 0 NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);

-- table: products
CREATE TABLE "products" (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`sku` text NOT NULL,
	`description` text NOT NULL,
	`hts_code` text,
	`country_of_origin` text NOT NULL,
	`quantity` real NOT NULL,
	`unit_of_measure` text NOT NULL,
	`unit_price` integer NOT NULL,
	`gross_weight` real,
	`net_weight` real,
	`notes` text,
	`source_document_id` text,
	`source_extraction_id` text,
	`source_line_key` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL, `product_name` text,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`source_document_id`) REFERENCES `documents`(`id`) ON UPDATE cascade ON DELETE set null,
	FOREIGN KEY (`source_extraction_id`) REFERENCES `document_extractions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "products_quantity_nonnegative" CHECK("quantity" >= 0),
	CONSTRAINT "products_unit_price_nonnegative" CHECK("unit_price" >= 0),
	CONSTRAINT "products_gross_weight_nonnegative" CHECK("gross_weight" is null or "gross_weight" >= 0),
	CONSTRAINT "products_net_weight_nonnegative" CHECK("net_weight" is null or "net_weight" >= 0)
);

-- table: semantic_search_index_metadata
CREATE TABLE `semantic_search_index_metadata` (
	`id` text PRIMARY KEY NOT NULL,
	`source_type` text NOT NULL,
	`source_record_id` text NOT NULL,
	`model_version` text NOT NULL,
	`index_version` text NOT NULL,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`indexed_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "semantic_search_index_source_check" CHECK("source_type" in ('hts_code', 'verified_classification', 'cbp_ruling'))
);

-- table: shipments
CREATE TABLE "shipments" (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`reference` text NOT NULL,
	`description` text,
	`origin_country` text NOT NULL,
	`destination_country` text NOT NULL,
	`supplier` text,
	`consignee` text,
	`transportation_mode` text NOT NULL,
	`bill_of_lading_number` text,
	`container_number` text,
	`estimated_departure` integer,
	`estimated_arrival` integer,
	`currency` text DEFAULT 'USD' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE cascade ON DELETE restrict,
	CONSTRAINT "shipments_status_check" CHECK("status" in ('draft', 'in_progress', 'under_review', 'completed', 'cancelled')),
	CONSTRAINT "shipments_transportation_mode_check" CHECK("transportation_mode" in ('ocean', 'air', 'truck', 'rail', 'other')),
	CONSTRAINT "shipments_currency_check" CHECK(length("currency") = 3)
);

-- table: tariff_measures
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
);

-- table: verified_classification_versions
CREATE TABLE `verified_classification_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`verified_classification_id` text NOT NULL,
	`version` integer NOT NULL,
	`snapshot_json` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`verified_classification_id`) REFERENCES `verified_classifications`(`id`) ON UPDATE cascade ON DELETE cascade
);

-- table: verified_classifications
CREATE TABLE `verified_classifications` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`product_id` text,
	`original_description` text NOT NULL,
	`normalized_description` text NOT NULL,
	`product_fingerprint` text NOT NULL,
	`manufacturer` text,
	`manufacturer_part_number` text,
	`sku` text,
	`material` text,
	`primary_function` text,
	`intended_use` text,
	`technical_characteristics` text,
	`confirmed_hts_code` text NOT NULL,
	`hts_edition_id` text,
	`classification_explanation` text,
	`supporting_evidence_json` text DEFAULT '[]' NOT NULL,
	`cbp_ruling_references_json` text DEFAULT '[]' NOT NULL,
	`reviewer_identifier` text,
	`verification_status` text DEFAULT 'current_edition_reviewed' NOT NULL,
	`verified_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE cascade ON DELETE set null,
	FOREIGN KEY (`hts_edition_id`) REFERENCES `hts_editions`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "verified_classifications_status_check" CHECK("verification_status" in ('current_edition_reviewed', 'new_edition_review_required', 'code_changed', 'code_no_longer_present', 'historical_classification', 'marked_for_revalidation'))
);

-- index: adcvd_cases_case_number_uidx
CREATE UNIQUE INDEX `adcvd_cases_case_number_uidx` ON `adcvd_cases` (`case_number`);

-- index: adcvd_cases_country_idx
CREATE INDEX `adcvd_cases_country_idx` ON `adcvd_cases` (`country`);

-- index: adcvd_cases_type_idx
CREATE INDEX `adcvd_cases_type_idx` ON `adcvd_cases` (`case_type`);

-- index: audit_events_action_idx
CREATE INDEX `audit_events_action_idx` ON `audit_events` (`action`);

-- index: audit_events_created_at_idx
CREATE INDEX `audit_events_created_at_idx` ON `audit_events` (`created_at`);

-- index: audit_events_entity_idx
CREATE INDEX `audit_events_entity_idx` ON `audit_events` (`entity_type`,`entity_id`);

-- index: audit_events_shipment_id_idx
CREATE INDEX `audit_events_shipment_id_idx` ON `audit_events` (`shipment_id`);

-- index: cbp_ruling_relationships_ruling_id_idx
CREATE INDEX `cbp_ruling_relationships_ruling_id_idx` ON `cbp_ruling_relationships` (`ruling_id`);

-- index: cbp_rulings_hts_code_idx
CREATE INDEX `cbp_rulings_hts_code_idx` ON `cbp_rulings` (`hts_code`);

-- index: cbp_rulings_normalized_uidx
CREATE UNIQUE INDEX `cbp_rulings_normalized_uidx` ON `cbp_rulings` (`normalized_ruling_number`);

-- index: cbp_rulings_status_idx
CREATE INDEX `cbp_rulings_status_idx` ON `cbp_rulings` (`status`);

-- index: classification_answers_product_id_idx
CREATE INDEX `classification_answers_product_id_idx` ON `classification_answers` (`product_id`);

-- index: classification_answers_question_id_idx
CREATE INDEX `classification_answers_question_id_idx` ON `classification_answers` (`question_id`);

-- index: classification_evidence_product_id_idx
CREATE INDEX `classification_evidence_product_id_idx` ON `classification_evidence` (`product_id`);

-- index: classification_evidence_run_id_idx
CREATE INDEX `classification_evidence_run_id_idx` ON `classification_evidence` (`recommendation_run_id`);

-- index: classification_questions_product_id_idx
CREATE INDEX `classification_questions_product_id_idx` ON `classification_questions` (`product_id`);

-- index: classification_questions_run_id_idx
CREATE INDEX `classification_questions_run_id_idx` ON `classification_questions` (`recommendation_run_id`);

-- index: companies_code_uidx
CREATE UNIQUE INDEX `companies_code_uidx` ON `companies` (`code`);

-- index: companies_name_idx
CREATE INDEX `companies_name_idx` ON `companies` (`name`);

-- index: companies_status_idx
CREATE INDEX `companies_status_idx` ON `companies` (`status`);

-- index: compliance_reports_generated_at_idx
CREATE INDEX `compliance_reports_generated_at_idx` ON `compliance_reports` (`generated_at`);

-- index: compliance_reports_shipment_id_idx
CREATE INDEX `compliance_reports_shipment_id_idx` ON `compliance_reports` (`shipment_id`);

-- index: compliance_reports_shipment_version_uidx
CREATE UNIQUE INDEX `compliance_reports_shipment_version_uidx` ON `compliance_reports` (`shipment_id`,`report_version`);

-- index: document_comparison_results_comparison_id_idx
CREATE INDEX `document_comparison_results_comparison_id_idx` ON `document_comparison_results` (`comparison_id`);

-- index: document_comparison_results_match_status_idx
CREATE INDEX `document_comparison_results_match_status_idx` ON `document_comparison_results` (`match_status`);

-- index: document_comparisons_pair_idx
CREATE INDEX `document_comparisons_pair_idx` ON `document_comparisons` (`invoice_document_id`,`packing_list_document_id`);

-- index: document_comparisons_shipment_id_idx
CREATE INDEX `document_comparisons_shipment_id_idx` ON `document_comparisons` (`shipment_id`);

-- index: document_extractions_document_id_idx
CREATE INDEX `document_extractions_document_id_idx` ON `document_extractions` (`document_id`);

-- index: document_extractions_shipment_id_idx
CREATE INDEX `document_extractions_shipment_id_idx` ON `document_extractions` (`shipment_id`);

-- index: document_extractions_status_idx
CREATE INDEX `document_extractions_status_idx` ON `document_extractions` (`status`);

-- index: document_ocr_pages_document_id_idx
CREATE INDEX `document_ocr_pages_document_id_idx` ON `document_ocr_pages` (`document_id`);

-- index: document_ocr_pages_extraction_id_idx
CREATE INDEX `document_ocr_pages_extraction_id_idx` ON `document_ocr_pages` (`extraction_id`);

-- index: documents_document_type_idx
CREATE INDEX `documents_document_type_idx` ON `documents` (`document_type`);

-- index: documents_shipment_id_idx
CREATE INDEX `documents_shipment_id_idx` ON `documents` (`shipment_id`);

-- index: documents_shipment_type_idx
CREATE INDEX `documents_shipment_type_idx` ON `documents` (`shipment_id`,`document_type`);

-- index: documents_storage_key_uidx
CREATE UNIQUE INDEX `documents_storage_key_uidx` ON `documents` (`storage_key`);

-- index: duty_estimates_hts_edition_id_idx
CREATE INDEX `duty_estimates_hts_edition_id_idx` ON `duty_estimates` (`hts_edition_id`);

-- index: duty_estimates_product_id_idx
CREATE INDEX `duty_estimates_product_id_idx` ON `duty_estimates` (`product_id`);

-- index: duty_estimates_shipment_id_idx
CREATE INDEX `duty_estimates_shipment_id_idx` ON `duty_estimates` (`shipment_id`);

-- index: duty_estimates_status_idx
CREATE INDEX `duty_estimates_status_idx` ON `duty_estimates` (`calculation_status`);

-- index: extraction_jobs_document_id_idx
CREATE INDEX `extraction_jobs_document_id_idx` ON `extraction_jobs` (`document_id`);

-- index: extraction_jobs_shipment_id_idx
CREATE INDEX `extraction_jobs_shipment_id_idx` ON `extraction_jobs` (`shipment_id`);

-- index: extraction_jobs_status_idx
CREATE INDEX `extraction_jobs_status_idx` ON `extraction_jobs` (`status`);

-- index: hts_assigned_code_validations_product_id_idx
CREATE INDEX `hts_assigned_code_validations_product_id_idx` ON `hts_assigned_code_validations` (`product_id`);

-- index: hts_assigned_code_validations_product_uidx
CREATE UNIQUE INDEX `hts_assigned_code_validations_product_uidx` ON `hts_assigned_code_validations` (`product_id`);

-- index: hts_assigned_code_validations_shipment_id_idx
CREATE INDEX `hts_assigned_code_validations_shipment_id_idx` ON `hts_assigned_code_validations` (`shipment_id`);

-- index: hts_assigned_code_validations_status_idx
CREATE INDEX `hts_assigned_code_validations_status_idx` ON `hts_assigned_code_validations` (`status`);

-- index: hts_classification_reviews_product_id_idx
CREATE INDEX `hts_classification_reviews_product_id_idx` ON `hts_classification_reviews` (`product_id`);

-- index: hts_classification_reviews_shipment_id_idx
CREATE INDEX `hts_classification_reviews_shipment_id_idx` ON `hts_classification_reviews` (`shipment_id`);

-- index: hts_codes_edition_id_idx
CREATE INDEX `hts_codes_edition_id_idx` ON `hts_codes` (`edition_id`);

-- index: hts_codes_edition_normalized_uidx
CREATE UNIQUE INDEX `hts_codes_edition_normalized_uidx` ON `hts_codes` (`edition_id`,`normalized_code`);

-- index: hts_codes_hts_code_idx
CREATE INDEX `hts_codes_hts_code_idx` ON `hts_codes` (`hts_code`);

-- index: hts_codes_normalized_code_idx
CREATE INDEX `hts_codes_normalized_code_idx` ON `hts_codes` (`normalized_code`);

-- index: hts_codes_parent_code_idx
CREATE INDEX `hts_codes_parent_code_idx` ON `hts_codes` (`parent_code`);

-- index: hts_editions_checksum_idx
CREATE INDEX `hts_editions_checksum_idx` ON `hts_editions` (`file_checksum`);

-- index: hts_editions_imported_at_idx
CREATE INDEX `hts_editions_imported_at_idx` ON `hts_editions` (`imported_at`);

-- index: hts_editions_is_active_idx
CREATE INDEX `hts_editions_is_active_idx` ON `hts_editions` (`is_active`);

-- index: hts_legal_notes_chapter_idx
CREATE INDEX `hts_legal_notes_chapter_idx` ON `hts_legal_notes` (`chapter_or_section`);

-- index: hts_legal_notes_edition_idx
CREATE INDEX `hts_legal_notes_edition_idx` ON `hts_legal_notes` (`hts_edition_id`);

-- index: hts_recommendation_candidates_run_id_idx
CREATE INDEX `hts_recommendation_candidates_run_id_idx` ON `hts_recommendation_candidates` (`recommendation_run_id`);

-- index: hts_recommendation_runs_product_id_idx
CREATE INDEX `hts_recommendation_runs_product_id_idx` ON `hts_recommendation_runs` (`product_id`);

-- index: hts_recommendation_runs_shipment_id_idx
CREATE INDEX `hts_recommendation_runs_shipment_id_idx` ON `hts_recommendation_runs` (`shipment_id`);

-- index: product_adcvd_reviews_case_id_idx
CREATE INDEX `product_adcvd_reviews_case_id_idx` ON `product_adcvd_reviews` (`adcvd_case_id`);

-- index: product_adcvd_reviews_product_id_idx
CREATE INDEX `product_adcvd_reviews_product_id_idx` ON `product_adcvd_reviews` (`product_id`);

-- index: product_adcvd_reviews_shipment_id_idx
CREATE INDEX `product_adcvd_reviews_shipment_id_idx` ON `product_adcvd_reviews` (`shipment_id`);

-- index: product_compliance_warnings_fingerprint_uidx
CREATE UNIQUE INDEX `product_compliance_warnings_fingerprint_uidx` ON `product_compliance_warnings` (`product_id`,`warning_type`,`fingerprint`);

-- index: product_compliance_warnings_product_id_idx
CREATE INDEX `product_compliance_warnings_product_id_idx` ON `product_compliance_warnings` (`product_id`);

-- index: product_compliance_warnings_shipment_id_idx
CREATE INDEX `product_compliance_warnings_shipment_id_idx` ON `product_compliance_warnings` (`shipment_id`);

-- index: product_compliance_warnings_type_idx
CREATE INDEX `product_compliance_warnings_type_idx` ON `product_compliance_warnings` (`warning_type`);

-- index: product_enriched_profiles_product_id_idx
CREATE INDEX `product_enriched_profiles_product_id_idx` ON `product_enriched_profiles` (`product_id`);

-- index: product_tariff_reviews_measure_id_idx
CREATE INDEX `product_tariff_reviews_measure_id_idx` ON `product_tariff_reviews` (`tariff_measure_id`);

-- index: product_tariff_reviews_product_id_idx
CREATE INDEX `product_tariff_reviews_product_id_idx` ON `product_tariff_reviews` (`product_id`);

-- index: product_tariff_reviews_shipment_id_idx
CREATE INDEX `product_tariff_reviews_shipment_id_idx` ON `product_tariff_reviews` (`shipment_id`);

-- index: product_web_research_auto_runs_fingerprint_idx
CREATE INDEX `product_web_research_auto_runs_fingerprint_idx` ON `product_web_research_auto_runs` (`query_fingerprint`);

-- index: product_web_research_auto_runs_product_id_idx
CREATE INDEX `product_web_research_auto_runs_product_id_idx` ON `product_web_research_auto_runs` (`product_id`);

-- index: product_web_research_auto_runs_status_idx
CREATE INDEX `product_web_research_auto_runs_status_idx` ON `product_web_research_auto_runs` (`status`);

-- index: product_web_research_cache_fingerprint_idx
CREATE INDEX `product_web_research_cache_fingerprint_idx` ON `product_web_research_cache` (`query_fingerprint`);

-- index: product_web_research_cache_product_id_idx
CREATE INDEX `product_web_research_cache_product_id_idx` ON `product_web_research_cache` (`product_id`);

-- index: product_web_research_usage_day_uidx
CREATE UNIQUE INDEX `product_web_research_usage_day_uidx` ON `product_web_research_usage` (`day_key`);

-- index: products_hts_code_idx
CREATE INDEX `products_hts_code_idx` ON `products` (`hts_code`);

-- index: products_product_name_idx
CREATE INDEX `products_product_name_idx` ON `products` (`product_name`);

-- index: products_shipment_id_idx
CREATE INDEX `products_shipment_id_idx` ON `products` (`shipment_id`);

-- index: products_shipment_sku_uidx
CREATE UNIQUE INDEX `products_shipment_sku_uidx` ON `products` (`shipment_id`,`sku`);

-- index: products_source_document_id_idx
CREATE INDEX `products_source_document_id_idx` ON `products` (`source_document_id`);

-- index: products_source_extraction_line_uidx
CREATE UNIQUE INDEX `products_source_extraction_line_uidx` ON `products` (`source_extraction_id`,`source_line_key`);

-- index: semantic_search_index_source_idx
CREATE INDEX `semantic_search_index_source_idx` ON `semantic_search_index_metadata` (`source_type`, `source_record_id`);

-- index: shipments_company_id_idx
CREATE INDEX `shipments_company_id_idx` ON `shipments` (`company_id`);

-- index: shipments_company_status_idx
CREATE INDEX `shipments_company_status_idx` ON `shipments` (`company_id`,`status`);

-- index: shipments_reference_uidx
CREATE UNIQUE INDEX `shipments_reference_uidx` ON `shipments` (`reference`);

-- index: shipments_status_idx
CREATE INDEX `shipments_status_idx` ON `shipments` (`status`);

-- index: tariff_measures_data_status_idx
CREATE INDEX `tariff_measures_data_status_idx` ON `tariff_measures` (`data_status`);

-- index: tariff_measures_identifier_type_uidx
CREATE UNIQUE INDEX `tariff_measures_identifier_type_uidx` ON `tariff_measures` (`official_identifier`,`measure_type`);

-- index: tariff_measures_type_idx
CREATE INDEX `tariff_measures_type_idx` ON `tariff_measures` (`measure_type`);

-- index: verified_classification_versions_parent_idx
CREATE INDEX `verified_classification_versions_parent_idx` ON `verified_classification_versions` (`verified_classification_id`);

-- index: verified_classifications_company_id_idx
CREATE INDEX `verified_classifications_company_id_idx` ON `verified_classifications` (`company_id`);

-- index: verified_classifications_fingerprint_idx
CREATE INDEX `verified_classifications_fingerprint_idx` ON `verified_classifications` (`product_fingerprint`);

-- index: verified_classifications_hts_code_idx
CREATE INDEX `verified_classifications_hts_code_idx` ON `verified_classifications` (`confirmed_hts_code`);

-- index: verified_classifications_sku_idx
CREATE INDEX `verified_classifications_sku_idx` ON `verified_classifications` (`sku`);