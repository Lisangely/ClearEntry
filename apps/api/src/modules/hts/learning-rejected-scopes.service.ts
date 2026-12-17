import {
  normalizeHtsForApproval,
  type LearningRejectedScope,
} from "@clearentry/shared";
import { and, eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  isPostgresProvider,
} from "../../database/postgres/pool";
import { learningRejectedScopes } from "../../database/schema";
import { productLearningFingerprint } from "./layout-fingerprint";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function mapRow(
  row: typeof learningRejectedScopes.$inferSelect,
): LearningRejectedScope {
  return {
    id: row.id,
    companyId: row.companyId,
    productFingerprint: row.productFingerprint,
    rejectedHtsCode: row.rejectedHtsCode,
    normalizedRejectedHts: row.normalizedRejectedHts,
    confirmedHtsCode: row.confirmedHtsCode ?? null,
    productName: row.productName ?? null,
    sourceEventId: row.sourceEventId ?? null,
    createdAt: toIso(row.createdAt),
  };
}

type PgRejectedRow = {
  id: string;
  company_id: string;
  product_fingerprint: string;
  rejected_hts_code: string;
  normalized_rejected_hts: string;
  confirmed_hts_code: string | null;
  product_name: string | null;
  source_event_id: string | null;
  created_at: number | string;
};

function mapPg(row: PgRejectedRow): LearningRejectedScope {
  return {
    id: row.id,
    companyId: row.company_id,
    productFingerprint: row.product_fingerprint,
    rejectedHtsCode: row.rejected_hts_code,
    normalizedRejectedHts: row.normalized_rejected_hts,
    confirmedHtsCode: row.confirmed_hts_code,
    productName: row.product_name,
    sourceEventId: row.source_event_id,
    createdAt: toIso(row.created_at),
  };
}

export function createLearningRejectedScopesService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;

  return {
    productFingerprint: productLearningFingerprint,

    async recordRejected(input: {
      companyId: string;
      productName: string;
      countryOfOrigin?: string | null;
      rejectedHtsCodes: string[];
      confirmedHtsCode?: string | null;
      sourceEventId?: string | null;
    }): Promise<number> {
      const fingerprint = productLearningFingerprint({
        productName: input.productName,
        countryOfOrigin: input.countryOfOrigin,
      });
      let recorded = 0;
      for (const code of input.rejectedHtsCodes.slice(0, 20)) {
        const normalized = normalizeHtsForApproval(code);
        if (!normalized) continue;
        try {
          if (isPostgresProvider()) {
            const pool = getAppPostgresPool();
            await pool.query(
              `INSERT INTO learning_rejected_scopes (
                 id, company_id, product_fingerprint, rejected_hts_code,
                 normalized_rejected_hts, confirmed_hts_code, product_name,
                 source_event_id, created_at
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
               ON CONFLICT (company_id, product_fingerprint, normalized_rejected_hts)
               DO UPDATE SET
                 confirmed_hts_code = COALESCE(EXCLUDED.confirmed_hts_code, learning_rejected_scopes.confirmed_hts_code),
                 source_event_id = COALESCE(EXCLUDED.source_event_id, learning_rejected_scopes.source_event_id)`,
              [
                createId(),
                input.companyId,
                fingerprint,
                code.trim(),
                normalized,
                input.confirmedHtsCode ?? null,
                input.productName,
                input.sourceEventId ?? null,
                Date.now(),
              ],
            );
            recorded += 1;
            continue;
          }
          try {
            await database.insert(learningRejectedScopes).values({
              id: createId(),
              companyId: input.companyId,
              productFingerprint: fingerprint,
              rejectedHtsCode: code.trim(),
              normalizedRejectedHts: normalized,
              confirmedHtsCode: input.confirmedHtsCode ?? null,
              productName: input.productName,
              sourceEventId: input.sourceEventId ?? null,
              createdAt: new Date(),
            });
            recorded += 1;
          } catch {
            // Unique conflict — already recorded for this company fingerprint.
          }
        } catch {
          // Idempotent / fail-soft.
        }
      }
      return recorded;
    },

    async listForProduct(input: {
      companyId: string;
      productName: string;
      countryOfOrigin?: string | null;
      limit?: number;
    }): Promise<LearningRejectedScope[]> {
      const fingerprint = productLearningFingerprint({
        productName: input.productName,
        countryOfOrigin: input.countryOfOrigin,
      });
      const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        const result = await pool.query<PgRejectedRow>(
          `SELECT * FROM learning_rejected_scopes
           WHERE company_id = $1 AND product_fingerprint = $2
           ORDER BY created_at DESC
           LIMIT $3`,
          [input.companyId, fingerprint, limit],
        );
        return result.rows.map(mapPg);
      }
      const rows = await database
        .select()
        .from(learningRejectedScopes)
        .where(
          and(
            eq(learningRejectedScopes.companyId, input.companyId),
            eq(learningRejectedScopes.productFingerprint, fingerprint),
          ),
        )
        .limit(limit);
      return rows.map(mapRow);
    },

    /**
     * Soft demote only — never blocks Auto-Approval. Returns codes to nudge
     * ranking away from previously rejected suggestions for this fingerprint.
     */
    async rejectedNormalizedSet(input: {
      companyId: string;
      productName: string;
      countryOfOrigin?: string | null;
    }): Promise<Set<string>> {
      const rows = await this.listForProduct({ ...input, limit: 50 });
      return new Set(rows.map((row) => row.normalizedRejectedHts));
    },
  };
}

export const learningRejectedScopesService =
  createLearningRejectedScopesService();
