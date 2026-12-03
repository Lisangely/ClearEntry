-- Rebuild FTS5 index with hts_code_id for hybrid semantic join.
DROP TABLE IF EXISTS `hts_codes_fts`;
--> statement-breakpoint
CREATE VIRTUAL TABLE IF NOT EXISTS `hts_codes_fts` USING fts5(
	hts_code_id UNINDEXED,
	hts_code,
	description,
	hierarchical_text,
	normalized_code UNINDEXED,
	edition_id UNINDEXED
);
