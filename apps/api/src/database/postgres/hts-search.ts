/**
 * Postgres HTS search helpers replacing SQLite FTS5 MATCH/bm25.
 * Uses tsvector column `hts_codes.search_vector` + GIN index from 0001_init.
 * Never invents codes or confidence — ranks only over stored official HTS text.
 */
export function buildHtsTsQuery(
  tokens: string[],
  mode: "and" | "or" = "and",
): string {
  const cleaned = tokens
    .map((token) => token.replace(/[^a-zA-Z0-9]/g, "").trim())
    .filter(Boolean);
  if (!cleaned.length) return "";
  return cleaned
    .map((token) => `${token}:*`)
    .join(mode === "or" ? " | " : " & ");
}

export const HTS_PG_SEARCH_SQL = `
SELECT
  id,
  edition_id,
  hts_code,
  normalized_code,
  description,
  parent_code,
  indent,
  statistical_suffix,
  unit_of_quantity,
  ts_rank_cd(search_vector, to_tsquery('english', $1)) AS rank
FROM hts_codes
WHERE edition_id = $2
  AND search_vector @@ to_tsquery('english', $1)
ORDER BY rank DESC
LIMIT $3
`;

export const HTS_PG_ILIKE_FALLBACK_SQL = `
SELECT
  id,
  edition_id,
  hts_code,
  normalized_code,
  description,
  parent_code,
  indent,
  statistical_suffix,
  unit_of_quantity,
  0::float8 AS rank
FROM hts_codes
WHERE edition_id = $1
  AND (
    description ILIKE ANY($2::text[])
    OR hts_code ILIKE ANY($2::text[])
  )
ORDER BY normalized_code ASC
LIMIT $3
`;

export type HtsPgSearchRow = {
  id: string;
  edition_id: string;
  hts_code: string;
  normalized_code: string;
  description: string;
  parent_code: string | null;
  indent: number | string | null;
  statistical_suffix: string | null;
  unit_of_quantity: string | null;
  rank: number | string;
};

export function mapHtsPgSearchRow(row: HtsPgSearchRow) {
  const normalized = row.normalized_code ?? "";
  return {
    htsCodeId: row.id,
    code: row.hts_code,
    description: row.description,
    chapter: normalized.length >= 2 ? normalized.slice(0, 2) : null,
    heading: normalized.length >= 4 ? normalized.slice(0, 4) : null,
    indent: Number(row.indent ?? 0),
    statisticalSuffix: row.statistical_suffix,
    unit: row.unit_of_quantity,
    rank: Number(row.rank ?? 0),
  };
}
