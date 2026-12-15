import {
  normalizeClientCountry,
  normalizeClientHtsDigits,
  normalizeClientProductName,
  type ClientHtsCompanyMappingResult,
  type ClientHtsReference,
  type ImportClientHtsReferencesInput,
} from "@clearentry/shared";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  isPostgresProvider,
} from "../../database/postgres/pool";
import { clientHtsReferences, companies } from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import {
  detectClientReferenceInternalConflict,
  resolveJtComputersCompanyMapping,
} from "./client-hts-references";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function mapRow(row: typeof clientHtsReferences.$inferSelect): ClientHtsReference {
  return {
    id: row.id,
    companyId: row.companyId,
    productName: row.productName,
    normalizedProductName: row.normalizedProductName,
    countryOfOrigin: row.countryOfOrigin,
    normalizedCountryOfOrigin: row.normalizedCountryOfOrigin,
    referenceHtsCode: row.referenceHtsCode,
    normalizedReferenceHts: row.normalizedReferenceHts,
    documentHtsCode: row.documentHtsCode,
    modifiedHtsCode: row.modifiedHtsCode,
    declarationsNeeded: row.declarationsNeeded,
    sourceLabel: row.sourceLabel,
    sourceRowNumber: row.sourceRowNumber,
    hasInternalConflict: Boolean(row.hasInternalConflict),
    legallyVerified: Boolean(row.legallyVerified),
    notes: row.notes,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

type PgClientHtsRow = {
  id: string;
  company_id: string;
  product_name: string;
  normalized_product_name: string;
  country_of_origin: string | null;
  normalized_country_of_origin: string | null;
  reference_hts_code: string;
  normalized_reference_hts: string;
  document_hts_code: string | null;
  modified_hts_code: string | null;
  declarations_needed: string | null;
  source_label: string | null;
  source_row_number: number | null;
  has_internal_conflict: number | boolean;
  legally_verified: number | boolean;
  notes: string | null;
  created_at: number | string;
  updated_at: number | string;
};

function mapPgRow(row: PgClientHtsRow): ClientHtsReference {
  return {
    id: row.id,
    companyId: row.company_id,
    productName: row.product_name,
    normalizedProductName: row.normalized_product_name,
    countryOfOrigin: row.country_of_origin,
    normalizedCountryOfOrigin: row.normalized_country_of_origin,
    referenceHtsCode: row.reference_hts_code,
    normalizedReferenceHts: row.normalized_reference_hts,
    documentHtsCode: row.document_hts_code,
    modifiedHtsCode: row.modified_hts_code,
    declarationsNeeded: row.declarations_needed,
    sourceLabel: row.source_label,
    sourceRowNumber: row.source_row_number,
    hasInternalConflict: Boolean(row.has_internal_conflict),
    legallyVerified: Boolean(row.legally_verified),
    notes: row.notes,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export function createClientHtsReferencesService(
  options?: { database?: Database },
) {
  const database = options?.database ?? defaultDb;

  async function ensureCompany(companyId: string) {
    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const result = await pool.query<{ id: string }>(
        `SELECT id FROM companies WHERE id = $1 LIMIT 1`,
        [companyId],
      );
      if (!result.rows[0]) {
        throw new HttpError(400, "Company does not exist", {
          field: "companyId",
        });
      }
      return;
    }
    const rows = await database
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1);
    if (!rows[0]) {
      throw new HttpError(400, "Company does not exist", {
        field: "companyId",
      });
    }
  }

  async function listCompaniesForMapping() {
    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const result = await pool.query<{
        id: string;
        name: string;
        code: string;
      }>(`SELECT id, name, code FROM companies ORDER BY name ASC`);
      return result.rows;
    }
    return database
      .select({
        id: companies.id,
        name: companies.name,
        code: companies.code,
      })
      .from(companies);
  }

  return {
    async mapJtComputersCompany(): Promise<ClientHtsCompanyMappingResult> {
      const rows = await listCompaniesForMapping();
      return resolveJtComputersCompanyMapping(rows);
    },

    async listForCompany(companyId: string): Promise<ClientHtsReference[]> {
      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        const result = await pool.query<PgClientHtsRow>(
          `SELECT * FROM client_hts_references
           WHERE company_id = $1
           ORDER BY normalized_product_name ASC, normalized_country_of_origin ASC NULLS LAST`,
          [companyId],
        );
        return result.rows.map(mapPgRow);
      }
      const rows = await database
        .select()
        .from(clientHtsReferences)
        .where(eq(clientHtsReferences.companyId, companyId))
        .orderBy(desc(clientHtsReferences.updatedAt));
      return rows.map(mapRow);
    },

    async findBestMatch(input: {
      companyId: string;
      productName: string;
      countryOfOrigin?: string | null;
    }): Promise<ClientHtsReference | null> {
      const productKey = normalizeClientProductName(input.productName);
      if (!productKey) return null;
      const countryKey = normalizeClientCountry(input.countryOfOrigin);

      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        if (countryKey) {
        const exact = await pool.query<PgClientHtsRow>(
            `SELECT * FROM client_hts_references
             WHERE company_id = $1
               AND normalized_product_name = $2
               AND normalized_country_of_origin = $3
             ORDER BY has_internal_conflict ASC, updated_at DESC
             LIMIT 1`,
            [input.companyId, productKey, countryKey],
          );
          if (exact.rows[0]) return mapPgRow(exact.rows[0]);
        }
        const fallback = await pool.query<PgClientHtsRow>(
          `SELECT * FROM client_hts_references
           WHERE company_id = $1
             AND normalized_product_name = $2
             AND COALESCE(normalized_country_of_origin, '') = ''
           ORDER BY has_internal_conflict ASC, updated_at DESC
           LIMIT 1`,
          [input.companyId, productKey],
        );
        if (fallback.rows[0]) return mapPgRow(fallback.rows[0]);

        // Prefer a single unambiguous product match across countries when all
        // share the same reference HTS; otherwise leave ranking without a hint.
        const all = await pool.query<PgClientHtsRow>(
          `SELECT * FROM client_hts_references
           WHERE company_id = $1 AND normalized_product_name = $2`,
          [input.companyId, productKey],
        );
        const codes = new Set(
          all.rows.map((row) => row.normalized_reference_hts),
        );
        if (all.rows.length > 0 && codes.size === 1) {
          return mapPgRow(all.rows[0]!);
        }
        return null;
      }

      const filters = [
        eq(clientHtsReferences.companyId, input.companyId),
        eq(clientHtsReferences.normalizedProductName, productKey),
      ];
      if (countryKey) {
        const exact = await database
          .select()
          .from(clientHtsReferences)
          .where(
            and(
              ...filters,
              eq(clientHtsReferences.normalizedCountryOfOrigin, countryKey),
            ),
          )
          .limit(1);
        if (exact[0]) return mapRow(exact[0]);
      }
      const nullCountry = await database
        .select()
        .from(clientHtsReferences)
        .where(
          and(
            ...filters,
            or(
              isNull(clientHtsReferences.normalizedCountryOfOrigin),
              eq(clientHtsReferences.normalizedCountryOfOrigin, ""),
            ),
          ),
        )
        .limit(1);
      if (nullCountry[0]) return mapRow(nullCountry[0]);

      const all = await database
        .select()
        .from(clientHtsReferences)
        .where(and(...filters));
      const codes = new Set(all.map((row) => row.normalizedReferenceHts));
      if (all.length > 0 && codes.size === 1) {
        return mapRow(all[0]!);
      }
      return null;
    },

    /**
     * Upsert client reference rows. Intended for isolated test environments.
     * Does not mark rows as legally verified and never overwrites product approvals.
     */
    async importReferences(
      input: ImportClientHtsReferencesInput,
    ): Promise<{ imported: number; conflicts: number; data: ClientHtsReference[] }> {
      await ensureCompany(input.companyId);
      const now = new Date();
      let imported = 0;
      let conflicts = 0;
      const saved: ClientHtsReference[] = [];

      for (const row of input.rows) {
        const normalizedProductName = normalizeClientProductName(row.productName);
        // Empty string (not SQL NULL) so unique indexes/upserts stay deterministic.
        const normalizedCountryOfOrigin =
          normalizeClientCountry(row.countryOfOrigin) ?? "";
        const normalizedReferenceHts = normalizeClientHtsDigits(
          row.referenceHtsCode,
        );
        if (!normalizedProductName || !normalizedReferenceHts) {
          continue;
        }
        const hasInternalConflict = detectClientReferenceInternalConflict({
          documentHtsCode: row.documentHtsCode,
          modifiedHtsCode: row.modifiedHtsCode,
          referenceHtsCode: row.referenceHtsCode,
        });
        if (hasInternalConflict) conflicts += 1;

        const payload = {
          companyId: input.companyId,
          productName: row.productName.trim(),
          normalizedProductName,
          countryOfOrigin: row.countryOfOrigin?.trim() || null,
          normalizedCountryOfOrigin,
          referenceHtsCode: row.referenceHtsCode.trim(),
          normalizedReferenceHts,
          documentHtsCode: row.documentHtsCode?.trim() || null,
          modifiedHtsCode: row.modifiedHtsCode?.trim() || null,
          declarationsNeeded: row.declarationsNeeded?.trim() || null,
          sourceLabel:
            row.sourceLabel?.trim() ||
            input.sourceLabel?.trim() ||
            "client_workbook",
          sourceRowNumber: row.sourceRowNumber ?? null,
          hasInternalConflict,
          legallyVerified: false,
          notes: row.notes?.trim() || null,
          updatedAt: now,
        };

        if (isPostgresProvider()) {
          const pool = getAppPostgresPool();
          const id = createId();
          const result = await pool.query<PgClientHtsRow>(
            `INSERT INTO client_hts_references (
               id, company_id, product_name, normalized_product_name,
               country_of_origin, normalized_country_of_origin,
               reference_hts_code, normalized_reference_hts,
               document_hts_code, modified_hts_code, declarations_needed,
               source_label, source_row_number, has_internal_conflict,
               legally_verified, notes, created_at, updated_at
             ) VALUES (
               $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,0,$15,$16,$16
             )
             ON CONFLICT (company_id, normalized_product_name, normalized_country_of_origin, normalized_reference_hts)
             DO UPDATE SET
               product_name = EXCLUDED.product_name,
               country_of_origin = EXCLUDED.country_of_origin,
               document_hts_code = EXCLUDED.document_hts_code,
               modified_hts_code = EXCLUDED.modified_hts_code,
               declarations_needed = EXCLUDED.declarations_needed,
               source_label = EXCLUDED.source_label,
               source_row_number = EXCLUDED.source_row_number,
               has_internal_conflict = EXCLUDED.has_internal_conflict,
               legally_verified = 0,
               notes = EXCLUDED.notes,
               updated_at = EXCLUDED.updated_at
             RETURNING *`,
            [
              id,
              payload.companyId,
              payload.productName,
              payload.normalizedProductName,
              payload.countryOfOrigin,
              payload.normalizedCountryOfOrigin,
              payload.referenceHtsCode,
              payload.normalizedReferenceHts,
              payload.documentHtsCode,
              payload.modifiedHtsCode,
              payload.declarationsNeeded,
              payload.sourceLabel,
              payload.sourceRowNumber,
              payload.hasInternalConflict ? 1 : 0,
              payload.notes,
              now.getTime(),
            ],
          );
          if (result.rows[0]) {
            saved.push(mapPgRow(result.rows[0]));
            imported += 1;
          }
          continue;
        }

        const existing = await database
          .select()
          .from(clientHtsReferences)
          .where(
            and(
              eq(clientHtsReferences.companyId, payload.companyId),
              eq(
                clientHtsReferences.normalizedProductName,
                payload.normalizedProductName,
              ),
              eq(
                clientHtsReferences.normalizedCountryOfOrigin,
                payload.normalizedCountryOfOrigin,
              ),
              eq(
                clientHtsReferences.normalizedReferenceHts,
                payload.normalizedReferenceHts,
              ),
            ),
          )
          .limit(1);

        if (existing[0]) {
          await database
            .update(clientHtsReferences)
            .set(payload)
            .where(eq(clientHtsReferences.id, existing[0].id));
          const refreshed = await database
            .select()
            .from(clientHtsReferences)
            .where(eq(clientHtsReferences.id, existing[0].id))
            .limit(1);
          if (refreshed[0]) saved.push(mapRow(refreshed[0]));
        } else {
          const id = createId();
          await database.insert(clientHtsReferences).values({
            id,
            ...payload,
            createdAt: now,
          });
          const inserted = await database
            .select()
            .from(clientHtsReferences)
            .where(eq(clientHtsReferences.id, id))
            .limit(1);
          if (inserted[0]) saved.push(mapRow(inserted[0]));
        }
        imported += 1;
      }

      return { imported, conflicts, data: saved };
    },
  };
}

export const clientHtsReferencesService = createClientHtsReferencesService();
