import {
  RUNTIME_APPROVAL_LEARNING_LABEL,
  RUNTIME_CORRECTION_LEARNING_LABEL,
  recordLearningEventInputSchema,
  type LearningEvent,
  type RecordLearningEventInput,
} from "@clearentry/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  isPostgresProvider,
} from "../../database/postgres/pool";
import { learningEvents } from "../../database/schema";
import { parseOrThrow } from "../../lib/parse";
import { createClientHtsReferencesService } from "./client-hts-references.service";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function stringifyJson(value: unknown): string | null {
  if (value == null) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

function parseJson(raw: string | null | undefined): unknown {
  if (raw == null || raw === "") return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function mapRow(row: typeof learningEvents.$inferSelect): LearningEvent {
  return {
    id: row.id,
    companyId: row.companyId,
    shipmentId: row.shipmentId ?? null,
    productId: row.productId ?? null,
    eventType: row.eventType as LearningEvent["eventType"],
    trustCategory: row.trustCategory as LearningEvent["trustCategory"],
    beforeJson: parseJson(row.beforeJson),
    afterJson: parseJson(row.afterJson),
    htsBefore: row.htsBefore ?? null,
    htsAfter: row.htsAfter ?? null,
    recommendationRunId: row.recommendationRunId ?? null,
    sourceDocumentId: row.sourceDocumentId ?? null,
    sourceExtractionId: row.sourceExtractionId ?? null,
    actorUserId: row.actorUserId ?? null,
    idempotencyKey: row.idempotencyKey,
    createdAt: toIso(row.createdAt),
  };
}

type PgLearningRow = {
  id: string;
  company_id: string;
  shipment_id: string | null;
  product_id: string | null;
  event_type: string;
  trust_category: string;
  before_json: string | null;
  after_json: string | null;
  hts_before: string | null;
  hts_after: string | null;
  recommendation_run_id: string | null;
  source_document_id: string | null;
  source_extraction_id: string | null;
  actor_user_id: string | null;
  idempotency_key: string;
  created_at: number | string;
};

function mapPgRow(row: PgLearningRow): LearningEvent {
  return {
    id: row.id,
    companyId: row.company_id,
    shipmentId: row.shipment_id,
    productId: row.product_id,
    eventType: row.event_type as LearningEvent["eventType"],
    trustCategory: row.trust_category as LearningEvent["trustCategory"],
    beforeJson: parseJson(row.before_json),
    afterJson: parseJson(row.after_json),
    htsBefore: row.hts_before,
    htsAfter: row.hts_after,
    recommendationRunId: row.recommendation_run_id,
    sourceDocumentId: row.source_document_id,
    sourceExtractionId: row.source_extraction_id,
    actorUserId: row.actor_user_id,
    idempotencyKey: row.idempotency_key,
    createdAt: toIso(row.created_at),
  };
}

export type PromoteLearningReferenceInput = {
  companyId: string;
  productName: string;
  countryOfOrigin?: string | null;
  productCode?: string | null;
  referenceHtsCode: string;
  documentHtsCode?: string | null;
  sourceLabel: string;
  notes?: string | null;
  eventId?: string | null;
};

/**
 * Continuous learning: append-only event capture + optional promotion into
 * company-scoped client_hts_references (ranking aids only).
 * Never invents HTS codes. Never changes Auto-Approval semantics.
 */
export function createContinuousLearningService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;
  const clientRefs = createClientHtsReferencesService({ database });

  async function findByIdempotencyKey(
    key: string,
  ): Promise<LearningEvent | null> {
    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const result = await pool.query<PgLearningRow>(
        `SELECT * FROM learning_events WHERE idempotency_key = $1 LIMIT 1`,
        [key],
      );
      return result.rows[0] ? mapPgRow(result.rows[0]) : null;
    }
    const rows = await database
      .select()
      .from(learningEvents)
      .where(eq(learningEvents.idempotencyKey, key))
      .limit(1);
    return rows[0] ? mapRow(rows[0]) : null;
  }

  return {
    findByIdempotencyKey,

    /**
     * Record a learning event. Idempotent on idempotencyKey.
     * Fail-soft: never throws to callers of product/HTS save paths.
     */
    async recordEvent(
      rawInput: RecordLearningEventInput,
    ): Promise<{ data: LearningEvent; created: boolean } | null> {
      try {
        const input = parseOrThrow(
          recordLearningEventInputSchema.safeParse(rawInput),
        );
        const existing = await findByIdempotencyKey(input.idempotencyKey);
        if (existing) {
          return { data: existing, created: false };
        }

        const id = createId();
        const now = new Date();
        const beforeJson = stringifyJson(input.beforeJson ?? null);
        const afterJson = stringifyJson(input.afterJson ?? null);

        if (isPostgresProvider()) {
          const pool = getAppPostgresPool();
          try {
            const result = await pool.query<PgLearningRow>(
              `INSERT INTO learning_events (
                 id, company_id, shipment_id, product_id, event_type, trust_category,
                 before_json, after_json, hts_before, hts_after,
                 recommendation_run_id, source_document_id, source_extraction_id,
                 actor_user_id, idempotency_key, created_at
               ) VALUES (
                 $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16
               )
               ON CONFLICT (idempotency_key) DO NOTHING
               RETURNING *`,
              [
                id,
                input.companyId,
                input.shipmentId ?? null,
                input.productId ?? null,
                input.eventType,
                input.trustCategory,
                beforeJson,
                afterJson,
                input.htsBefore ?? null,
                input.htsAfter ?? null,
                input.recommendationRunId ?? null,
                input.sourceDocumentId ?? null,
                input.sourceExtractionId ?? null,
                input.actorUserId ?? null,
                input.idempotencyKey,
                now.getTime(),
              ],
            );
            if (result.rows[0]) {
              return { data: mapPgRow(result.rows[0]), created: true };
            }
            const raced = await findByIdempotencyKey(input.idempotencyKey);
            return raced ? { data: raced, created: false } : null;
          } catch (error) {
            const raced = await findByIdempotencyKey(input.idempotencyKey);
            if (raced) return { data: raced, created: false };
            throw error;
          }
        }

        try {
          await database.insert(learningEvents).values({
            id,
            companyId: input.companyId,
            shipmentId: input.shipmentId ?? null,
            productId: input.productId ?? null,
            eventType: input.eventType,
            trustCategory: input.trustCategory,
            beforeJson,
            afterJson,
            htsBefore: input.htsBefore ?? null,
            htsAfter: input.htsAfter ?? null,
            recommendationRunId: input.recommendationRunId ?? null,
            sourceDocumentId: input.sourceDocumentId ?? null,
            sourceExtractionId: input.sourceExtractionId ?? null,
            actorUserId: input.actorUserId ?? null,
            idempotencyKey: input.idempotencyKey,
            createdAt: now,
          });
        } catch (error) {
          const raced = await findByIdempotencyKey(input.idempotencyKey);
          if (raced) return { data: raced, created: false };
          throw error;
        }

        const rows = await database
          .select()
          .from(learningEvents)
          .where(eq(learningEvents.id, id))
          .limit(1);
        return rows[0] ? { data: mapRow(rows[0]), created: true } : null;
      } catch {
        return null;
      }
    },

    async listForCompany(
      companyId: string,
      options?: { limit?: number; eventType?: string },
    ): Promise<LearningEvent[]> {
      const limit = Math.min(Math.max(options?.limit ?? 50, 1), 500);
      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        const params: unknown[] = [companyId];
        let sql = `SELECT * FROM learning_events WHERE company_id = $1`;
        if (options?.eventType) {
          params.push(options.eventType);
          sql += ` AND event_type = $${params.length}`;
        }
        params.push(limit);
        sql += ` ORDER BY created_at DESC LIMIT $${params.length}`;
        const result = await pool.query<PgLearningRow>(sql, params);
        return result.rows.map(mapPgRow);
      }

      const filters = [eq(learningEvents.companyId, companyId)];
      if (options?.eventType) {
        filters.push(eq(learningEvents.eventType, options.eventType));
      }
      const rows = await database
        .select()
        .from(learningEvents)
        .where(and(...filters))
        .orderBy(desc(learningEvents.createdAt))
        .limit(limit);
      return rows.map(mapRow);
    },

    /**
     * Promote a confirmed/approved HTS into company-scoped client references.
     * Ranking aid only — legally_verified stays false.
     */
    async promoteToClientReference(
      input: PromoteLearningReferenceInput,
    ): Promise<{ promoted: boolean; referenceId: string | null }> {
      try {
        const name = input.productName?.trim();
        const hts = input.referenceHtsCode?.trim();
        if (!name || !hts || !input.companyId) {
          return { promoted: false, referenceId: null };
        }
        const notesParts = [
          input.notes?.trim() || null,
          input.eventId ? `learning_event:${input.eventId}` : null,
          "Promoted by continuous learning. Ranking aid only; not legally verified.",
        ].filter(Boolean);

        const result = await clientRefs.importReferences({
          companyId: input.companyId,
          sourceLabel: input.sourceLabel,
          rows: [
            {
              productName: name,
              countryOfOrigin: input.countryOfOrigin ?? null,
              productCode: input.productCode ?? null,
              referenceHtsCode: hts,
              documentHtsCode: input.documentHtsCode ?? null,
              sourceLabel: input.sourceLabel,
              notes: notesParts.join(" "),
            },
          ],
        });
        const row = result.data[0] ?? null;
        return {
          promoted: result.imported > 0,
          referenceId: row?.id ?? null,
        };
      } catch {
        return { promoted: false, referenceId: null };
      }
    },

    /**
     * Capture manual HTS confirm + promote company knowledge.
     */
    async captureManualHtsConfirmation(input: {
      companyId: string;
      shipmentId: string;
      productId: string;
      productName: string;
      countryOfOrigin?: string | null;
      productCode?: string | null;
      documentHtsCode?: string | null;
      htsBefore?: string | null;
      htsAfter: string;
      recommendationRunId?: string | null;
      rejectedHtsCodes?: string[];
      actorUserId?: string | null;
    }): Promise<LearningEvent | null> {
      const recorded = await this.recordEvent({
        companyId: input.companyId,
        shipmentId: input.shipmentId,
        productId: input.productId,
        eventType: "hts_manual_confirmed",
        trustCategory: "verified_approval",
        beforeJson: {
          htsCode: input.htsBefore ?? null,
        },
        afterJson: {
          htsCode: input.htsAfter,
          productName: input.productName,
          countryOfOrigin: input.countryOfOrigin ?? null,
          productCode: input.productCode ?? null,
          rejectedHtsCodes: input.rejectedHtsCodes ?? [],
        },
        htsBefore: input.htsBefore ?? null,
        htsAfter: input.htsAfter,
        recommendationRunId: input.recommendationRunId ?? null,
        actorUserId: input.actorUserId ?? null,
        idempotencyKey: `hts_manual_confirmed:${input.productId}:${input.htsAfter}:${input.recommendationRunId ?? "none"}`,
      });

      if (recorded?.created) {
        // Promote by product name + COO only. Shipment SKUs are not stable
        // catalog codes and would pollute SKU-first client-ref lookup.
        await this.promoteToClientReference({
          companyId: input.companyId,
          productName: input.productName,
          countryOfOrigin: input.countryOfOrigin,
          productCode: null,
          referenceHtsCode: input.htsAfter,
          documentHtsCode: input.documentHtsCode,
          sourceLabel: RUNTIME_APPROVAL_LEARNING_LABEL,
          eventId: recorded.data.id,
        });

        if (input.rejectedHtsCodes?.length) {
          const rejectedEvent = await this.recordEvent({
            companyId: input.companyId,
            shipmentId: input.shipmentId,
            productId: input.productId,
            eventType: "candidate_rejected_scope",
            trustCategory: "suggestion",
            afterJson: {
              confirmedHts: input.htsAfter,
              rejectedHtsCodes: input.rejectedHtsCodes.slice(0, 20),
              productName: input.productName,
            },
            htsAfter: input.htsAfter,
            recommendationRunId: input.recommendationRunId ?? null,
            idempotencyKey: `candidate_rejected_scope:${input.productId}:${input.recommendationRunId ?? "none"}`,
          });
          const { createLearningRejectedScopesService } = await import(
            "./learning-rejected-scopes.service"
          );
          await createLearningRejectedScopesService({
            database,
          }).recordRejected({
            companyId: input.companyId,
            productName: input.productName,
            countryOfOrigin: input.countryOfOrigin,
            rejectedHtsCodes: input.rejectedHtsCodes,
            confirmedHtsCode: input.htsAfter,
            sourceEventId: rejectedEvent?.data.id ?? recorded.data.id,
          });
        }
      }

      return recorded?.data ?? null;
    },

    /**
     * Capture first transition to auto_approved + conservative promote
     * (document/original HTS that matched top recommendation).
     */
    async captureAutoApproved(input: {
      companyId: string;
      shipmentId: string;
      productId: string;
      productName: string;
      countryOfOrigin?: string | null;
      productCode?: string | null;
      originalHtsCode: string;
      recommendedHtsCode: string;
      recommendationRunId?: string | null;
      ruleVersion?: string | null;
    }): Promise<LearningEvent | null> {
      const recorded = await this.recordEvent({
        companyId: input.companyId,
        shipmentId: input.shipmentId,
        productId: input.productId,
        eventType: "hts_auto_approved",
        trustCategory: "auto_approved_outcome",
        afterJson: {
          originalHtsCode: input.originalHtsCode,
          recommendedHtsCode: input.recommendedHtsCode,
          productName: input.productName,
          ruleVersion: input.ruleVersion ?? null,
        },
        htsBefore: input.originalHtsCode,
        htsAfter: input.recommendedHtsCode,
        recommendationRunId: input.recommendationRunId ?? null,
        idempotencyKey: `hts_auto_approved:${input.productId}:${input.recommendedHtsCode}:${input.ruleVersion ?? "v"}`,
      });

      // Event only: promoting every auto-approval into client_hts_references
      // mid-batch changes findBestMatch for later products and can flip
      // exact-match outcomes to client_reference_conflict. Manual confirms
      // and explicit HTS corrections still promote.
      return recorded?.data ?? null;
    },

    /**
     * Capture product field correction when HTS (or identity+HTS) changes on save.
     */
    async captureProductCorrection(input: {
      companyId: string;
      shipmentId: string;
      productId: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
      htsBefore?: string | null;
      htsAfter?: string | null;
      productName: string;
      countryOfOrigin?: string | null;
      productCode?: string | null;
      documentHtsCode?: string | null;
      actorUserId?: string | null;
    }): Promise<LearningEvent | null> {
      const htsAfter = input.htsAfter?.trim() || null;
      const recorded = await this.recordEvent({
        companyId: input.companyId,
        shipmentId: input.shipmentId,
        productId: input.productId,
        eventType: "product_fields_corrected",
        trustCategory: "correction",
        beforeJson: input.before,
        afterJson: input.after,
        htsBefore: input.htsBefore ?? null,
        htsAfter,
        actorUserId: input.actorUserId ?? null,
        idempotencyKey: `product_fields_corrected:${input.productId}:${JSON.stringify(input.after).slice(0, 120)}`,
      });

      // Only promote when the working HTS actually changed — description-only
      // edits must not rewrite company reference memory.
      const htsBefore = input.htsBefore?.trim() || null;
      if (recorded?.created && htsAfter && htsAfter !== htsBefore) {
        await this.promoteToClientReference({
          companyId: input.companyId,
          productName: input.productName,
          countryOfOrigin: input.countryOfOrigin,
          productCode: null,
          referenceHtsCode: htsAfter,
          documentHtsCode: input.documentHtsCode,
          sourceLabel: RUNTIME_CORRECTION_LEARNING_LABEL,
          eventId: recorded.data.id,
        });
      }

      return recorded?.data ?? null;
    },

    async captureExtractionApproved(input: {
      companyId: string;
      shipmentId: string;
      sourceDocumentId?: string | null;
      sourceExtractionId: string;
      lineCount: number;
      correctedLineCount: number;
      actorUserId?: string | null;
    }): Promise<LearningEvent | null> {
      const recorded = await this.recordEvent({
        companyId: input.companyId,
        shipmentId: input.shipmentId,
        productId: null,
        eventType:
          input.correctedLineCount > 0
            ? "extraction_line_corrected"
            : "extraction_approved",
        trustCategory:
          input.correctedLineCount > 0 ? "correction" : "observation",
        afterJson: {
          lineCount: input.lineCount,
          correctedLineCount: input.correctedLineCount,
        },
        sourceDocumentId: input.sourceDocumentId ?? null,
        sourceExtractionId: input.sourceExtractionId,
        actorUserId: input.actorUserId ?? null,
        idempotencyKey: `extraction_approved:${input.sourceExtractionId}`,
      });
      return recorded?.data ?? null;
    },
  };
}

export const continuousLearningService = createContinuousLearningService();
