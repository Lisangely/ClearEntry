import type {
  DocumentLayoutFingerprint,
  DocumentLayoutKind,
} from "@clearentry/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  isPostgresProvider,
} from "../../database/postgres/pool";
import { documentLayoutFingerprints } from "../../database/schema";
import {
  applyCompanyLayoutMapping,
  buildFieldToHeaderMapping,
  computeLayoutFingerprintHash,
  documentKindFromExtraction,
} from "./layout-fingerprint";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function parseMapping(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string" && value.trim()) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function mapRow(
  row: typeof documentLayoutFingerprints.$inferSelect,
): DocumentLayoutFingerprint {
  return {
    id: row.id,
    companyId: row.companyId,
    documentKind: row.documentKind as DocumentLayoutKind,
    fingerprintHash: row.fingerprintHash,
    mappingJson: parseMapping(row.mappingJson),
    boundaryHintsJson: row.boundaryHintsJson
      ? (JSON.parse(row.boundaryHintsJson) as Record<string, unknown>)
      : null,
    version: row.version,
    trustCategory: row.trustCategory as DocumentLayoutFingerprint["trustCategory"],
    enabled: Boolean(row.enabled),
    sourceExtractionId: row.sourceExtractionId ?? null,
    disabledAt: toIso(row.disabledAt),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
  };
}

type PgLayoutRow = {
  id: string;
  company_id: string;
  document_kind: string;
  fingerprint_hash: string;
  mapping_json: string;
  boundary_hints_json: string | null;
  version: number;
  trust_category: string;
  enabled: number | boolean;
  source_extraction_id: string | null;
  disabled_at: number | string | null;
  created_at: number | string;
  updated_at: number | string;
};

function mapPg(row: PgLayoutRow): DocumentLayoutFingerprint {
  return mapRow({
    id: row.id,
    companyId: row.company_id,
    documentKind: row.document_kind,
    fingerprintHash: row.fingerprint_hash,
    mappingJson: row.mapping_json,
    boundaryHintsJson: row.boundary_hints_json,
    version: row.version,
    trustCategory: row.trust_category,
    enabled: Boolean(row.enabled),
    sourceExtractionId: row.source_extraction_id,
    disabledAt:
      row.disabled_at == null
        ? null
        : new Date(
            typeof row.disabled_at === "number"
              ? row.disabled_at
              : Number(row.disabled_at),
          ),
    createdAt: new Date(
      typeof row.created_at === "number"
        ? row.created_at
        : Number(row.created_at),
    ),
    updatedAt: new Date(
      typeof row.updated_at === "number"
        ? row.updated_at
        : Number(row.updated_at),
    ),
  } as typeof documentLayoutFingerprints.$inferSelect);
}

export function createLayoutFingerprintService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;

  return {
    computeHash: computeLayoutFingerprintHash,
    buildMapping: buildFieldToHeaderMapping,
    applyMapping: applyCompanyLayoutMapping,
    documentKindFromExtraction,

    async findEnabled(input: {
      companyId: string;
      documentKind: DocumentLayoutKind;
      fingerprintHash: string;
    }): Promise<DocumentLayoutFingerprint | null> {
      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        const result = await pool.query<PgLayoutRow>(
          `SELECT * FROM document_layout_fingerprints
           WHERE company_id = $1
             AND document_kind = $2
             AND fingerprint_hash = $3
             AND enabled = 1
           LIMIT 1`,
          [input.companyId, input.documentKind, input.fingerprintHash],
        );
        return result.rows[0] ? mapPg(result.rows[0]) : null;
      }
      const rows = await database
        .select()
        .from(documentLayoutFingerprints)
        .where(
          and(
            eq(documentLayoutFingerprints.companyId, input.companyId),
            eq(documentLayoutFingerprints.documentKind, input.documentKind),
            eq(
              documentLayoutFingerprints.fingerprintHash,
              input.fingerprintHash,
            ),
            eq(documentLayoutFingerprints.enabled, true),
          ),
        )
        .limit(1);
      return rows[0] ? mapRow(rows[0]) : null;
    },

    async listForCompany(
      companyId: string,
      options?: { limit?: number; enabledOnly?: boolean },
    ): Promise<DocumentLayoutFingerprint[]> {
      const limit = Math.min(Math.max(options?.limit ?? 50, 1), 200);
      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        const params: unknown[] = [companyId];
        let sql = `SELECT * FROM document_layout_fingerprints WHERE company_id = $1`;
        if (options?.enabledOnly) sql += ` AND enabled = 1`;
        params.push(limit);
        sql += ` ORDER BY updated_at DESC LIMIT $${params.length}`;
        const result = await pool.query<PgLayoutRow>(sql, params);
        return result.rows.map(mapPg);
      }
      const filters = [eq(documentLayoutFingerprints.companyId, companyId)];
      if (options?.enabledOnly) {
        filters.push(eq(documentLayoutFingerprints.enabled, true));
      }
      const rows = await database
        .select()
        .from(documentLayoutFingerprints)
        .where(and(...filters))
        .orderBy(desc(documentLayoutFingerprints.updatedAt))
        .limit(limit);
      return rows.map(mapRow);
    },

    /**
     * Upsert company layout memory. Same hash updates mapping and bumps version.
     */
    async upsert(input: {
      companyId: string;
      documentKind: DocumentLayoutKind;
      headers: string[];
      fieldIndexes: Partial<Record<string, number>>;
      trustCategory?: DocumentLayoutFingerprint["trustCategory"];
      sourceExtractionId?: string | null;
      boundaryHints?: Record<string, unknown> | null;
    }): Promise<DocumentLayoutFingerprint | null> {
      try {
        const fingerprintHash = computeLayoutFingerprintHash(input.headers);
        const mapping = buildFieldToHeaderMapping(
          input.headers,
          input.fieldIndexes,
        );
        if (Object.keys(mapping).length === 0) return null;
        const now = new Date();
        const existing = await this.findEnabled({
          companyId: input.companyId,
          documentKind: input.documentKind,
          fingerprintHash,
        });

        if (isPostgresProvider()) {
          const pool = getAppPostgresPool();
          if (existing) {
            const result = await pool.query<PgLayoutRow>(
              `UPDATE document_layout_fingerprints SET
                 mapping_json = $1,
                 boundary_hints_json = $2,
                 version = version + 1,
                 trust_category = $3,
                 source_extraction_id = COALESCE($4, source_extraction_id),
                 enabled = 1,
                 disabled_at = NULL,
                 updated_at = $5
               WHERE id = $6
               RETURNING *`,
              [
                JSON.stringify(mapping),
                input.boundaryHints
                  ? JSON.stringify(input.boundaryHints)
                  : null,
                input.trustCategory ?? existing.trustCategory,
                input.sourceExtractionId ?? null,
                now.getTime(),
                existing.id,
              ],
            );
            return result.rows[0] ? mapPg(result.rows[0]) : existing;
          }
          const id = createId();
          const result = await pool.query<PgLayoutRow>(
            `INSERT INTO document_layout_fingerprints (
               id, company_id, document_kind, fingerprint_hash, mapping_json,
               boundary_hints_json, version, trust_category, enabled,
               source_extraction_id, disabled_at, created_at, updated_at
             ) VALUES ($1,$2,$3,$4,$5,$6,1,$7,1,$8,NULL,$9,$9)
             ON CONFLICT (company_id, document_kind, fingerprint_hash)
             DO UPDATE SET
               mapping_json = EXCLUDED.mapping_json,
               boundary_hints_json = EXCLUDED.boundary_hints_json,
               version = document_layout_fingerprints.version + 1,
               trust_category = EXCLUDED.trust_category,
               source_extraction_id = COALESCE(EXCLUDED.source_extraction_id, document_layout_fingerprints.source_extraction_id),
               enabled = 1,
               disabled_at = NULL,
               updated_at = EXCLUDED.updated_at
             RETURNING *`,
            [
              id,
              input.companyId,
              input.documentKind,
              fingerprintHash,
              JSON.stringify(mapping),
              input.boundaryHints ? JSON.stringify(input.boundaryHints) : null,
              input.trustCategory ?? "observation",
              input.sourceExtractionId ?? null,
              now.getTime(),
            ],
          );
          return result.rows[0] ? mapPg(result.rows[0]) : null;
        }

        if (existing) {
          await database
            .update(documentLayoutFingerprints)
            .set({
              mappingJson: JSON.stringify(mapping),
              boundaryHintsJson: input.boundaryHints
                ? JSON.stringify(input.boundaryHints)
                : null,
              version: existing.version + 1,
              trustCategory: input.trustCategory ?? existing.trustCategory,
              sourceExtractionId:
                input.sourceExtractionId ?? existing.sourceExtractionId,
              enabled: true,
              disabledAt: null,
              updatedAt: now,
            })
            .where(eq(documentLayoutFingerprints.id, existing.id));
          const rows = await database
            .select()
            .from(documentLayoutFingerprints)
            .where(eq(documentLayoutFingerprints.id, existing.id))
            .limit(1);
          return rows[0] ? mapRow(rows[0]) : existing;
        }

        const id = createId();
        await database.insert(documentLayoutFingerprints).values({
          id,
          companyId: input.companyId,
          documentKind: input.documentKind,
          fingerprintHash,
          mappingJson: JSON.stringify(mapping),
          boundaryHintsJson: input.boundaryHints
            ? JSON.stringify(input.boundaryHints)
            : null,
          version: 1,
          trustCategory: input.trustCategory ?? "observation",
          enabled: true,
          sourceExtractionId: input.sourceExtractionId ?? null,
          createdAt: now,
          updatedAt: now,
        });
        const rows = await database
          .select()
          .from(documentLayoutFingerprints)
          .where(eq(documentLayoutFingerprints.id, id))
          .limit(1);
        return rows[0] ? mapRow(rows[0]) : null;
      } catch {
        return null;
      }
    },

    async disable(id: string, companyId: string): Promise<boolean> {
      const now = new Date();
      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        const result = await pool.query(
          `UPDATE document_layout_fingerprints
           SET enabled = 0, disabled_at = $1, updated_at = $1
           WHERE id = $2 AND company_id = $3`,
          [now.getTime(), id, companyId],
        );
        return (result.rowCount ?? 0) > 0;
      }
      const existing = await database
        .select({ id: documentLayoutFingerprints.id })
        .from(documentLayoutFingerprints)
        .where(
          and(
            eq(documentLayoutFingerprints.id, id),
            eq(documentLayoutFingerprints.companyId, companyId),
          ),
        )
        .limit(1);
      if (!existing[0]) return false;
      await database
        .update(documentLayoutFingerprints)
        .set({
          enabled: false,
          disabledAt: now,
          updatedAt: now,
        })
        .where(eq(documentLayoutFingerprints.id, id));
      return true;
    },

    /**
     * Resolve column indexes for a header row using company memory when present.
     * Falls back to caller-provided global indexes (fail-open).
     */
    async resolveIndexes(input: {
      companyId: string | null | undefined;
      documentKind: DocumentLayoutKind;
      headers: string[];
      fallbackIndexes: Partial<Record<string, number>>;
    }): Promise<{
      indexes: Partial<Record<string, number>>;
      usedFingerprint: DocumentLayoutFingerprint | null;
    }> {
      if (!input.companyId) {
        return { indexes: input.fallbackIndexes, usedFingerprint: null };
      }
      const hash = computeLayoutFingerprintHash(input.headers);
      const fingerprint = await this.findEnabled({
        companyId: input.companyId,
        documentKind: input.documentKind,
        fingerprintHash: hash,
      });
      if (!fingerprint) {
        return { indexes: input.fallbackIndexes, usedFingerprint: null };
      }
      const applied = applyCompanyLayoutMapping(
        input.headers,
        fingerprint.mappingJson,
      );
      if (!applied) {
        return { indexes: input.fallbackIndexes, usedFingerprint: null };
      }
      return {
        indexes: { ...input.fallbackIndexes, ...applied },
        usedFingerprint: fingerprint,
      };
    },
  };
}

export const layoutFingerprintService = createLayoutFingerprintService();
