import {
  normalizeHtsCode,
  type HtsEdition,
  type HtsReferenceCode,
} from "@clearentry/shared";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../database/postgres/pool";
import type { ParsedHtsEntry } from "./hts-parse-types";

export type HtsEditionRow = {
  id: string;
  edition_label: string;
  revision_number: string | null;
  publication_date: string | null;
  source: string;
  source_url: string | null;
  source_filename: string | null;
  file_format: string | null;
  file_checksum: string | null;
  import_status: string;
  is_active: number | string | boolean;
  rejected_count: number | string;
  warning_count: number | string;
  import_warnings_json: string | null;
  effective_from: string | null;
  effective_to: string | null;
  imported_at: number | string;
  code_count: number | string;
  created_at: number | string;
  updated_at: number | string;
};

export type HtsCodeRow = {
  id: string;
  edition_id: string;
  hts_code: string;
  normalized_code: string;
  parent_code: string | null;
  statistical_suffix: string | null;
  description: string;
  indent: number | string | null;
  classification_level: string;
  unit_of_quantity: string | null;
  general_rate: string | null;
  special_rate: string | null;
  column_2_rate: string | null;
  quota_quantity: string | null;
  additional_duties: string | null;
  source_metadata: string | null;
  created_at: number | string;
};

function parseWarningsJson(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => String(item));
  } catch {
    return [];
  }
}

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  const date =
    value instanceof Date
      ? value
      : typeof value === "number"
        ? new Date(value)
        : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function asBool(value: number | string | boolean | null | undefined) {
  if (typeof value === "boolean") return value;
  return Number(value ?? 0) === 1;
}

export function mapEditionRow(row: HtsEditionRow): HtsEdition {
  return {
    id: row.id,
    editionLabel: row.edition_label,
    revisionNumber: row.revision_number ?? null,
    publicationDate: row.publication_date ?? null,
    source: row.source,
    sourceUrl: row.source_url,
    sourceFilename: row.source_filename ?? null,
    fileFormat: (row.file_format as HtsEdition["fileFormat"]) ?? null,
    fileChecksum: row.file_checksum ?? null,
    importStatus: row.import_status as HtsEdition["importStatus"],
    isActive: asBool(row.is_active),
    rejectedCount: Number(row.rejected_count ?? 0),
    warningCount: Number(row.warning_count ?? 0),
    importWarnings: parseWarningsJson(row.import_warnings_json),
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    importedAt: toIso(requireEpochMs(row.imported_at)) ?? new Date(0).toISOString(),
    codeCount: Number(row.code_count ?? 0),
  };
}

export function mapCodeRow(
  row: HtsCodeRow,
  edition: HtsEditionRow,
): HtsReferenceCode {
  return {
    id: row.id,
    editionId: row.edition_id,
    htsCode: row.hts_code,
    normalizedCode: row.normalized_code,
    parentCode: row.parent_code ?? null,
    statisticalSuffix: row.statistical_suffix ?? null,
    description: row.description,
    indent: row.indent == null ? null : Number(row.indent),
    classificationLevel:
      row.classification_level as HtsReferenceCode["classificationLevel"],
    unitOfQuantity: row.unit_of_quantity,
    generalRate: row.general_rate,
    specialRate: row.special_rate,
    column2Rate: row.column_2_rate,
    quotaQuantity: row.quota_quantity,
    additionalDuties: row.additional_duties,
    editionLabel: edition.edition_label,
    source: edition.source,
    publicationDate: edition.publication_date ?? null,
    effectiveFrom: edition.effective_from,
    effectiveTo: edition.effective_to,
  };
}

export async function listHtsEditionsPostgres() {
  const pool = getAppPostgresPool();
  const result = await pool.query<HtsEditionRow>(
    `SELECT * FROM hts_editions ORDER BY imported_at DESC`,
  );
  return result.rows.map(mapEditionRow);
}

export async function getHtsEditionPostgres(editionId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<HtsEditionRow>(
    `SELECT * FROM hts_editions WHERE id = $1 LIMIT 1`,
    [editionId],
  );
  return result.rows[0] ? mapEditionRow(result.rows[0]) : null;
}

export async function getActiveOrLatestHtsEditionPostgres() {
  const pool = getAppPostgresPool();
  const active = await pool.query<HtsEditionRow>(
    `SELECT * FROM hts_editions
     WHERE is_active = 1
     ORDER BY imported_at DESC
     LIMIT 1`,
  );
  if (active.rows[0]) return mapEditionRow(active.rows[0]);

  const latest = await pool.query<HtsEditionRow>(
    `SELECT * FROM hts_editions ORDER BY imported_at DESC LIMIT 1`,
  );
  return latest.rows[0] ? mapEditionRow(latest.rows[0]) : null;
}

/** Strict active edition only (no latest fallback) — Find Matches / assigned validation. */
export async function getActiveHtsEditionPostgres() {
  const pool = getAppPostgresPool();
  const active = await pool.query<HtsEditionRow>(
    `SELECT * FROM hts_editions
     WHERE is_active = 1
     ORDER BY imported_at DESC
     LIMIT 1`,
  );
  return active.rows[0] ? mapEditionRow(active.rows[0]) : null;
}

export type HtsCodeIndexRow = {
  id: string;
  htsCode: string;
  normalizedCode: string;
  parentCode: string | null;
  description: string;
  classificationLevel: string;
  generalRate: string | null;
  specialRate: string | null;
};

/** Full edition code set for in-memory local FTS/relevance ranking (parity with SQLite). */
export async function listHtsCodeIndexRowsPostgres(
  editionId: string,
): Promise<HtsCodeIndexRow[]> {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    id: string;
    hts_code: string;
    normalized_code: string;
    parent_code: string | null;
    description: string;
    classification_level: string;
    general_rate: string | null;
    special_rate: string | null;
  }>(
    `SELECT id, hts_code, normalized_code, parent_code, description,
            classification_level, general_rate, special_rate
     FROM hts_codes
     WHERE edition_id = $1
     ORDER BY normalized_code ASC`,
    [editionId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    htsCode: row.hts_code,
    normalizedCode: row.normalized_code,
    parentCode: row.parent_code ?? null,
    description: row.description,
    classificationLevel: row.classification_level,
    generalRate: row.general_rate,
    specialRate: row.special_rate,
  }));
}

export async function listHtsCodesByIdsPostgres(ids: string[]) {
  if (ids.length === 0) return [] as HtsCodeIndexRow[];
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    id: string;
    hts_code: string;
    normalized_code: string;
    parent_code: string | null;
    description: string;
    classification_level: string;
    general_rate: string | null;
    special_rate: string | null;
  }>(
    `SELECT id, hts_code, normalized_code, parent_code, description,
            classification_level, general_rate, special_rate
     FROM hts_codes
     WHERE id = ANY($1::text[])`,
    [ids],
  );
  return result.rows.map((row) => ({
    id: row.id,
    htsCode: row.hts_code,
    normalizedCode: row.normalized_code,
    parentCode: row.parent_code ?? null,
    description: row.description,
    classificationLevel: row.classification_level,
    generalRate: row.general_rate,
    specialRate: row.special_rate,
  }));
}

export async function getHtsCodeByIdPostgres(codeId: string) {
  const rows = await listHtsCodesByIdsPostgres([codeId]);
  return rows[0] ?? null;
}

export async function findHtsEditionByChecksumPostgres(checksum: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<HtsEditionRow>(
    `SELECT * FROM hts_editions
     WHERE file_checksum = $1
     ORDER BY imported_at DESC
     LIMIT 1`,
    [checksum],
  );
  return result.rows[0] ? mapEditionRow(result.rows[0]) : null;
}

export async function deleteHtsEditionPostgres(editionId: string) {
  const pool = getAppPostgresPool();
  // Codes cascade via FK.
  await pool.query(`DELETE FROM hts_editions WHERE id = $1`, [editionId]);
}

export async function setActiveHtsEditionPostgres(editionId: string) {
  const pool = getAppPostgresPool();
  const now = Date.now();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE hts_editions
       SET is_active = 0, updated_at = $1
       WHERE is_active = 1`,
      [now],
    );
    await client.query(
      `UPDATE hts_editions
       SET is_active = 1, updated_at = $1
       WHERE id = $2`,
      [now, editionId],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function insertHtsEditionPostgres(input: {
  id: string;
  editionLabel: string;
  revisionNumber?: string | null;
  publicationDate?: string | null;
  source: string;
  sourceUrl?: string | null;
  sourceFilename?: string | null;
  fileFormat: string | null;
  fileChecksum: string;
  importStatus: string;
  isActive?: boolean;
  rejectedCount?: number;
  warningCount?: number;
  importWarningsJson?: string;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  codeCount?: number;
  importedAt?: number;
}) {
  const pool = getAppPostgresPool();
  const now = input.importedAt ?? Date.now();
  await pool.query(
    `INSERT INTO hts_editions (
       id, edition_label, revision_number, publication_date, source, source_url,
       source_filename, file_format, file_checksum, import_status, is_active,
       rejected_count, warning_count, import_warnings_json, effective_from,
       effective_to, imported_at, code_count, created_at, updated_at
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20
     )`,
    [
      input.id,
      input.editionLabel,
      input.revisionNumber ?? null,
      input.publicationDate ?? null,
      input.source,
      input.sourceUrl ?? null,
      input.sourceFilename ?? null,
      input.fileFormat,
      input.fileChecksum,
      input.importStatus,
      input.isActive ? 1 : 0,
      input.rejectedCount ?? 0,
      input.warningCount ?? 0,
      input.importWarningsJson ?? "[]",
      input.effectiveFrom ?? null,
      input.effectiveTo ?? null,
      now,
      input.codeCount ?? 0,
      now,
      now,
    ],
  );
}

export async function updateHtsEditionPostgres(
  editionId: string,
  patch: {
    importStatus?: string;
    isActive?: boolean;
    rejectedCount?: number;
    warningCount?: number;
    importWarningsJson?: string;
    codeCount?: number;
    clearActiveOthers?: boolean;
  },
) {
  const pool = getAppPostgresPool();
  const now = Date.now();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (patch.clearActiveOthers) {
      await client.query(
        `UPDATE hts_editions
         SET is_active = 0, updated_at = $1
         WHERE is_active = 1`,
        [now],
      );
    }

    const sets: string[] = ["updated_at = $1"];
    const values: unknown[] = [now];
    let idx = 2;

    if (patch.importStatus !== undefined) {
      sets.push(`import_status = $${idx++}`);
      values.push(patch.importStatus);
    }
    if (patch.isActive !== undefined) {
      sets.push(`is_active = $${idx++}`);
      values.push(patch.isActive ? 1 : 0);
    }
    if (patch.rejectedCount !== undefined) {
      sets.push(`rejected_count = $${idx++}`);
      values.push(patch.rejectedCount);
    }
    if (patch.warningCount !== undefined) {
      sets.push(`warning_count = $${idx++}`);
      values.push(patch.warningCount);
    }
    if (patch.importWarningsJson !== undefined) {
      sets.push(`import_warnings_json = $${idx++}`);
      values.push(patch.importWarningsJson);
    }
    if (patch.codeCount !== undefined) {
      sets.push(`code_count = $${idx++}`);
      values.push(patch.codeCount);
    }

    values.push(editionId);
    await client.query(
      `UPDATE hts_editions SET ${sets.join(", ")} WHERE id = $${idx}`,
      values,
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function insertHtsCodesBatchPostgres(
  editionId: string,
  batch: ParsedHtsEntry[],
  createdAt = Date.now(),
) {
  if (batch.length === 0) return;
  const pool = getAppPostgresPool();
  const colsPerRow = 17;
  const values: unknown[] = [];
  const placeholders: string[] = [];

  batch.forEach((row, index) => {
    const base = index * colsPerRow;
    placeholders.push(
      `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10},$${base + 11},$${base + 12},$${base + 13},$${base + 14},$${base + 15},$${base + 16},$${base + 17})`,
    );
    values.push(
      createId(),
      editionId,
      row.htsCode,
      row.normalizedCode,
      row.parentCode,
      row.statisticalSuffix,
      row.description,
      row.indent,
      row.classificationLevel,
      row.unitOfQuantity,
      row.generalRate,
      row.specialRate,
      row.column2Rate,
      row.quotaQuantity,
      row.additionalDuties,
      row.sourceMetadata,
      createdAt,
    );
  });

  await pool.query(
    `INSERT INTO hts_codes (
       id, edition_id, hts_code, normalized_code, parent_code, statistical_suffix,
       description, indent, classification_level, unit_of_quantity, general_rate,
       special_rate, column_2_rate, quota_quantity, additional_duties,
       source_metadata, created_at
     ) VALUES ${placeholders.join(",")}`,
    values,
  );
}

type JoinedHtsRow = HtsCodeRow & {
  edition_label: string;
  edition_source: string;
  edition_publication_date: string | null;
  edition_effective_from: string | null;
  edition_effective_to: string | null;
};

function mapJoinedCode(row: JoinedHtsRow): HtsReferenceCode {
  return mapCodeRow(row, {
    id: row.edition_id,
    edition_label: row.edition_label,
    revision_number: null,
    publication_date: row.edition_publication_date,
    source: row.edition_source,
    source_url: null,
    source_filename: null,
    file_format: null,
    file_checksum: null,
    import_status: "completed",
    is_active: 1,
    rejected_count: 0,
    warning_count: 0,
    import_warnings_json: "[]",
    effective_from: row.edition_effective_from,
    effective_to: row.edition_effective_to,
    imported_at: 0,
    code_count: 0,
    created_at: 0,
    updated_at: 0,
  });
}

const JOINED_CODE_SELECT = `
  c.id, c.edition_id, c.hts_code, c.normalized_code, c.parent_code,
  c.statistical_suffix, c.description, c.indent, c.classification_level,
  c.unit_of_quantity, c.general_rate, c.special_rate, c.column_2_rate,
  c.quota_quantity, c.additional_duties, c.source_metadata, c.created_at,
  e.edition_label, e.source AS edition_source,
  e.publication_date AS edition_publication_date,
  e.effective_from AS edition_effective_from,
  e.effective_to AS edition_effective_to
`;

export async function findExactHtsCodePostgres(
  editionId: string,
  normalized: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<JoinedHtsRow>(
    `SELECT ${JOINED_CODE_SELECT}
     FROM hts_codes c
     INNER JOIN hts_editions e ON e.id = c.edition_id
     WHERE c.edition_id = $1 AND c.normalized_code = $2
     LIMIT 1`,
    [editionId, normalized],
  );
  const row = result.rows[0];
  return row ? mapJoinedCode(row) : null;
}

export async function findMoreSpecificHtsCodesPostgres(
  editionId: string,
  normalized: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<JoinedHtsRow>(
    `SELECT ${JOINED_CODE_SELECT}
     FROM hts_codes c
     INNER JOIN hts_editions e ON e.id = c.edition_id
     WHERE c.edition_id = $1
       AND c.normalized_code LIKE $2
       AND length(c.normalized_code) > $3
     ORDER BY c.normalized_code ASC
     LIMIT 5`,
    [editionId, `${normalized}%`, normalized.length],
  );
  return result.rows.map(mapJoinedCode);
}

export async function searchHtsCodesPostgres(input: {
  editionId: string;
  q?: string | null;
  code?: string | null;
  description?: string | null;
  heading?: string | null;
  subheading?: string | null;
  limit: number;
}) {
  const pool = getAppPostgresPool();
  const filters: string[] = ["c.edition_id = $1"];
  const values: unknown[] = [input.editionId];
  let idx = 2;

  if (input.code?.trim()) {
    const normalized = normalizeHtsCode(input.code) ?? input.code.trim();
    filters.push(`c.normalized_code LIKE $${idx++}`);
    values.push(`${normalized}%`);
  }
  if (input.heading?.trim()) {
    const normalized = normalizeHtsCode(input.heading) ?? input.heading.trim();
    filters.push(`c.normalized_code LIKE $${idx++}`);
    values.push(`${normalized}%`);
  }
  if (input.subheading?.trim()) {
    const normalized =
      normalizeHtsCode(input.subheading) ?? input.subheading.trim();
    filters.push(`c.normalized_code LIKE $${idx++}`);
    values.push(`${normalized}%`);
  }
  if (input.description?.trim()) {
    filters.push(`c.description ILIKE $${idx++}`);
    values.push(`%${input.description.trim()}%`);
  }
  if (input.q?.trim()) {
    const q = input.q.trim();
    const normalized = normalizeHtsCode(q);
    filters.push(
      `(c.description ILIKE $${idx} OR c.hts_code ILIKE $${idx + 1} OR (${normalized ? `c.normalized_code LIKE $${idx + 2}` : "FALSE"}))`,
    );
    values.push(`%${q}%`, `%${q}%`);
    idx += 2;
    if (normalized) {
      values.push(`${normalized}%`);
      idx += 1;
    }
  }

  values.push(input.limit);
  const result = await pool.query<JoinedHtsRow>(
    `SELECT ${JOINED_CODE_SELECT}
     FROM hts_codes c
     INNER JOIN hts_editions e ON e.id = c.edition_id
     WHERE ${filters.join(" AND ")}
     ORDER BY c.normalized_code ASC
     LIMIT $${idx}`,
    values,
  );
  return result.rows.map(mapJoinedCode);
}

export async function getHtsCodeByCodePostgres(
  code: string,
  editionId?: string,
) {
  const edition = editionId
    ? await getHtsEditionPostgres(editionId)
    : await getActiveOrLatestHtsEditionPostgres();
  if (!edition) return { edition: null, reference: null as HtsReferenceCode | null };

  const normalized = normalizeHtsCode(code);
  if (!normalized) {
    return { edition, reference: null as HtsReferenceCode | null };
  }
  const reference = await findExactHtsCodePostgres(edition.id, normalized);
  return { edition, reference };
}
