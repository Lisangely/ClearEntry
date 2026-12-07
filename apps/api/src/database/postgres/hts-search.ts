/**
 * Postgres HTS search helpers replacing SQLite FTS5 MATCH/bm25.
 * Uses tsvector column `hts_codes.search_vector` + GIN index from 0001_init.
 */
export function buildHtsTsQuery(tokens: string[]): string {
  return tokens
    .map((token) => token.replace(/[^a-zA-Z0-9]/g, "").trim())
    .filter(Boolean)
    .map((token) => `${token}:*`)
    .join(" & ");
}

export const HTS_PG_SEARCH_SQL = `
SELECT
  id,
  edition_id,
  hts_code,
  normalized_code,
  description,
  ts_rank_cd(search_vector, to_tsquery('english', $1)) AS rank
FROM hts_codes
WHERE edition_id = $2
  AND search_vector @@ to_tsquery('english', $1)
ORDER BY rank DESC
LIMIT $3
`;
