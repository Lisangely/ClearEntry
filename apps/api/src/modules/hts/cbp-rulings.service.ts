import {
  buildCrossRulingUrl,
  cbpRulingStatusSchema,
  importCbpRulingSchema,
  normalizeRulingNumber,
  searchCbpRulingsSchema,
  type CbpRuling,
  type ImportCbpRulingInput,
  type SearchCbpRulingsInput,
} from "@clearentry/shared";
import { and, desc, eq, like, sql } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import {
  cbpRulingRelationships,
  cbpRulings,
} from "../../database/schema";
import { env } from "../../config";
import { HttpError } from "../../lib/http-error";
import { parseOrThrow } from "../../lib/parse";
import { getCrossAutomationStatus } from "./cbp-cross-client";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function mapRuling(row: typeof cbpRulings.$inferSelect): CbpRuling {
  return {
    id: row.id,
    rulingNumber: row.rulingNumber,
    rulingDate: row.rulingDate,
    officialUrl: row.officialUrl,
    productDescription: row.productDescription,
    productType: row.productType,
    materials: row.materials,
    intendedUse: row.intendedUse,
    technicalCharacteristics: row.technicalCharacteristics,
    htsCode: row.htsCode,
    reasoning: row.reasoning,
    legalReferences: row.legalReferences,
    status: cbpRulingStatusSchema.parse(row.status),
    statusNotes: row.statusNotes,
    lastVerifiedAt: toIso(row.lastVerifiedAt),
    sourceMode: row.sourceMode as CbpRuling["sourceMode"],
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
  };
}

export function createCbpRulingsService(options?: { database?: Database }) {
  const database = options?.database ?? defaultDb;

  return {
    getAutomationStatus() {
      return { data: getCrossAutomationStatus() };
    },

    async search(rawInput: SearchCbpRulingsInput = {}) {
      const input = parseOrThrow(searchCbpRulingsSchema.safeParse(rawInput));
      const filters = [];
      if (input.q) {
        const pattern = `%${input.q.toLowerCase()}%`;
        filters.push(
          sql`(
            lower(${cbpRulings.rulingNumber}) like ${pattern}
            or lower(${cbpRulings.productDescription}) like ${pattern}
            or lower(coalesce(${cbpRulings.productType}, '')) like ${pattern}
            or lower(coalesce(${cbpRulings.materials}, '')) like ${pattern}
            or lower(coalesce(${cbpRulings.htsCode}, '')) like ${pattern}
          )`,
        );
      }
      if (input.htsCode) {
        filters.push(like(cbpRulings.htsCode, `${input.htsCode}%`));
      }
      if (input.status) {
        filters.push(eq(cbpRulings.status, input.status));
      }

      const rows = await database
        .select()
        .from(cbpRulings)
        .where(filters.length ? and(...filters) : sql`1=1`)
        .orderBy(desc(cbpRulings.updatedAt))
        .limit(input.limit ?? 25);

      return {
        data: rows.map(mapRuling),
        meta: {
          ...getCrossAutomationStatus(),
          count: rows.length,
        },
      };
    },

    async getById(id: string) {
      const rows = await database
        .select()
        .from(cbpRulings)
        .where(eq(cbpRulings.id, id))
        .limit(1);
      if (!rows[0]) throw new HttpError(404, "CBP ruling not found");

      const relationships = await database
        .select()
        .from(cbpRulingRelationships)
        .where(eq(cbpRulingRelationships.rulingId, id));

      return {
        data: {
          ...mapRuling(rows[0]),
          relationships: relationships.map((rel) => ({
            id: rel.id,
            relatedRulingId: rel.relatedRulingId,
            relatedRulingNumber: rel.relatedRulingNumber,
            relationshipType: rel.relationshipType,
            sourceReference: rel.sourceReference,
          })),
        },
      };
    },

    async importManual(rawInput: ImportCbpRulingInput) {
      const input = parseOrThrow(importCbpRulingSchema.safeParse(rawInput));
      if (input.importToken !== env.htsImportToken) {
        throw new HttpError(
          403,
          "CBP ruling import requires the local import token. Set HTS_IMPORT_TOKEN or use the documented local workflow.",
        );
      }

      const normalized = normalizeRulingNumber(input.rulingNumber);
      const officialUrl =
        input.officialUrl?.trim() || buildCrossRulingUrl(normalized);

      if (!officialUrl.includes("rulings.cbp.gov") && !officialUrl.includes("cbp.gov")) {
        throw new HttpError(
          400,
          "Official URL must point to a CBP / CROSS host (rulings.cbp.gov or cbp.gov).",
        );
      }

      const existing = await database
        .select()
        .from(cbpRulings)
        .where(eq(cbpRulings.normalizedRulingNumber, normalized))
        .limit(1);

      const now = new Date();
      let rulingId = existing[0]?.id;

      if (existing[0]) {
        await database
          .update(cbpRulings)
          .set({
            rulingNumber: normalized,
            rulingDate: input.rulingDate?.trim() || null,
            officialUrl,
            productDescription: input.productDescription.trim(),
            productType: input.productType?.trim() || null,
            materials: input.materials?.trim() || null,
            intendedUse: input.intendedUse?.trim() || null,
            technicalCharacteristics:
              input.technicalCharacteristics?.trim() || null,
            htsCode: input.htsCode?.trim() || null,
            reasoning: input.reasoning?.trim() || null,
            legalReferences: input.legalReferences?.trim() || null,
            status: input.status,
            statusNotes: input.statusNotes?.trim() || null,
            lastVerifiedAt: now,
            sourceMode: "manual",
            updatedAt: now,
          })
          .where(eq(cbpRulings.id, existing[0].id));
      } else {
        rulingId = createId();
        await database.insert(cbpRulings).values({
          id: rulingId,
          rulingNumber: normalized,
          normalizedRulingNumber: normalized,
          rulingDate: input.rulingDate?.trim() || null,
          officialUrl,
          productDescription: input.productDescription.trim(),
          productType: input.productType?.trim() || null,
          materials: input.materials?.trim() || null,
          intendedUse: input.intendedUse?.trim() || null,
          technicalCharacteristics:
            input.technicalCharacteristics?.trim() || null,
          htsCode: input.htsCode?.trim() || null,
          reasoning: input.reasoning?.trim() || null,
          legalReferences: input.legalReferences?.trim() || null,
          status: input.status,
          statusNotes: input.statusNotes?.trim() || null,
          lastVerifiedAt: now,
          sourceMode: "manual",
          createdAt: now,
          updatedAt: now,
        });
      }

      if (!rulingId) {
        throw new HttpError(500, "Ruling import did not persist");
      }

      if (input.relatedRulings?.length) {
        for (const related of input.relatedRulings) {
          const relatedNormalized = normalizeRulingNumber(
            related.relatedRulingNumber,
          );
          const relatedRow = await database
            .select({ id: cbpRulings.id })
            .from(cbpRulings)
            .where(eq(cbpRulings.normalizedRulingNumber, relatedNormalized))
            .limit(1);

          const duplicate = await database
            .select({ id: cbpRulingRelationships.id })
            .from(cbpRulingRelationships)
            .where(
              and(
                eq(cbpRulingRelationships.rulingId, rulingId),
                eq(
                  cbpRulingRelationships.relatedRulingNumber,
                  related.relatedRulingNumber.trim(),
                ),
                eq(
                  cbpRulingRelationships.relationshipType,
                  related.relationshipType,
                ),
              ),
            )
            .limit(1);
          if (duplicate[0]) continue;

          await database.insert(cbpRulingRelationships).values({
            id: createId(),
            rulingId,
            relatedRulingId: relatedRow[0]?.id ?? null,
            relatedRulingNumber: related.relatedRulingNumber.trim(),
            relationshipType: related.relationshipType,
            sourceReference: related.sourceReference?.trim() || null,
            createdAt: now,
          });
        }
      }

      return this.getById(rulingId);
    },

    async listAllForMatching(limit = 200) {
      const rows = await database
        .select()
        .from(cbpRulings)
        .orderBy(desc(cbpRulings.updatedAt))
        .limit(limit);
      return rows.map(mapRuling);
    },

    async count() {
      const rows = await database
        .select({ count: sql<number>`count(*)` })
        .from(cbpRulings);
      return Number(rows[0]?.count ?? 0);
    },
  };
}

export const cbpRulingsService = createCbpRulingsService();
