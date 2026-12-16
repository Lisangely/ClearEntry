import {
  normalizeClientCountry,
  normalizeClientHtsDigits,
  normalizeClientProductCode,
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
  defaultSourceLabelForClient,
  detectClientReferenceInternalConflict,
  parseDbImportsCommercialInvoiceWorkbook,
  resolveClientCompanyMapping,
  resolveDbImportsCompanyMapping,
  resolveJtComputersCompanyMapping,
  type ClientHtsWorkbookParseResult,
} from "./client-hts-references";
import { readWorkbookSheets } from "../extractions/parsers/workbook-sheet";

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
    productCode: row.productCode ?? null,
    normalizedProductCode: row.normalizedProductCode ?? "",
    componentContents: row.componentContents ?? null,
    parentProductCode: row.parentProductCode ?? null,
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
  product_code: string | null;
  normalized_product_code: string | null;
  component_contents: string | null;
  parent_product_code: string | null;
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
    productCode: row.product_code ?? null,
    normalizedProductCode: row.normalized_product_code ?? "",
    componentContents: row.component_contents ?? null,
    parentProductCode: row.parent_product_code ?? null,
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

  async function findExistingKey(input: {
    companyId: string;
    normalizedProductName: string;
    normalizedCountryOfOrigin: string;
    normalizedProductCode: string;
    normalizedReferenceHts: string;
  }): Promise<ClientHtsReference | null> {
    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const result = await pool.query<PgClientHtsRow>(
        `SELECT * FROM client_hts_references
         WHERE company_id = $1
           AND normalized_product_name = $2
           AND normalized_country_of_origin = $3
           AND normalized_product_code = $4
           AND normalized_reference_hts = $5
         LIMIT 1`,
        [
          input.companyId,
          input.normalizedProductName,
          input.normalizedCountryOfOrigin,
          input.normalizedProductCode,
          input.normalizedReferenceHts,
        ],
      );
      return result.rows[0] ? mapPgRow(result.rows[0]) : null;
    }
    const rows = await database
      .select()
      .from(clientHtsReferences)
      .where(
        and(
          eq(clientHtsReferences.companyId, input.companyId),
          eq(
            clientHtsReferences.normalizedProductName,
            input.normalizedProductName,
          ),
          eq(
            clientHtsReferences.normalizedCountryOfOrigin,
            input.normalizedCountryOfOrigin,
          ),
          eq(
            clientHtsReferences.normalizedProductCode,
            input.normalizedProductCode,
          ),
          eq(
            clientHtsReferences.normalizedReferenceHts,
            input.normalizedReferenceHts,
          ),
        ),
      )
      .limit(1);
    return rows[0] ? mapRow(rows[0]) : null;
  }

  return {
    async mapJtComputersCompany(): Promise<ClientHtsCompanyMappingResult> {
      const rows = await listCompaniesForMapping();
      return resolveJtComputersCompanyMapping(rows);
    },

    async mapDbImportsCompany(): Promise<ClientHtsCompanyMappingResult> {
      const rows = await listCompaniesForMapping();
      return resolveDbImportsCompanyMapping(rows);
    },

    async mapClientCompany(
      clientKey: "db_imports" | "jt_computers" | "generic",
      query?: string,
    ): Promise<ClientHtsCompanyMappingResult> {
      const rows = await listCompaniesForMapping();
      return resolveClientCompanyMapping(clientKey, rows, query);
    },

    async listForCompany(companyId: string): Promise<ClientHtsReference[]> {
      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        const result = await pool.query<PgClientHtsRow>(
          `SELECT * FROM client_hts_references
           WHERE company_id = $1
           ORDER BY normalized_product_name ASC, normalized_product_code ASC, normalized_country_of_origin ASC NULLS LAST`,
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
      productCode?: string | null;
    }): Promise<ClientHtsReference | null> {
      const productKey = normalizeClientProductName(input.productName);
      const productCodeKey = normalizeClientProductCode(input.productCode);
      const countryKey = normalizeClientCountry(input.countryOfOrigin);

      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();

        // Prefer exact product-code match so kit components keep their own HTS.
        if (productCodeKey) {
          if (countryKey) {
            const byCodeCountry = await pool.query<PgClientHtsRow>(
              `SELECT * FROM client_hts_references
               WHERE company_id = $1
                 AND normalized_product_code = $2
                 AND normalized_country_of_origin = $3
               ORDER BY has_internal_conflict ASC, updated_at DESC
               LIMIT 1`,
              [input.companyId, productCodeKey, countryKey],
            );
            if (byCodeCountry.rows[0]) return mapPgRow(byCodeCountry.rows[0]);
          }
          const byCode = await pool.query<PgClientHtsRow>(
            `SELECT * FROM client_hts_references
             WHERE company_id = $1
               AND normalized_product_code = $2
             ORDER BY has_internal_conflict ASC, updated_at DESC
             LIMIT 1`,
            [input.companyId, productCodeKey],
          );
          if (byCode.rows[0]) {
            const codes = await pool.query<{ normalized_reference_hts: string }>(
              `SELECT DISTINCT normalized_reference_hts
               FROM client_hts_references
               WHERE company_id = $1 AND normalized_product_code = $2`,
              [input.companyId, productCodeKey],
            );
            if (codes.rows.length === 1) return mapPgRow(byCode.rows[0]);
          }
        }

        if (!productKey) return null;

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

      if (productCodeKey) {
        const codeFilters = [
          eq(clientHtsReferences.companyId, input.companyId),
          eq(clientHtsReferences.normalizedProductCode, productCodeKey),
        ];
        if (countryKey) {
          const byCodeCountry = await database
            .select()
            .from(clientHtsReferences)
            .where(
              and(
                ...codeFilters,
                eq(clientHtsReferences.normalizedCountryOfOrigin, countryKey),
              ),
            )
            .limit(1);
          if (byCodeCountry[0]) return mapRow(byCodeCountry[0]);
        }
        const byCode = await database
          .select()
          .from(clientHtsReferences)
          .where(and(...codeFilters));
        const codeSet = new Set(byCode.map((row) => row.normalizedReferenceHts));
        if (byCode.length > 0 && codeSet.size === 1) {
          return mapRow(byCode[0]!);
        }
      }

      if (!productKey) return null;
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

    parseDbImportsWorkbook(
      buffer: Buffer,
      options?: { sourceLabel?: string },
    ): ClientHtsWorkbookParseResult {
      const sheets = readWorkbookSheets(buffer);
      const sheet =
        sheets.find(
          (entry) => entry.sheetName.toLowerCase() === "sheet1",
        ) ?? sheets[0];
      if (!sheet) {
        return {
          sourceLabel:
            options?.sourceLabel ?? defaultSourceLabelForClient("db_imports"),
          rows: [],
          acceptedRows: [],
          excluded: [],
          duplicates: [],
          flagged: [],
          summary: {
            accepted: 0,
            excluded: 0,
            duplicates: 0,
            flagged: 0,
            totalSourceRows: 0,
            productLineRows: 0,
            sourceLabel:
              options?.sourceLabel ?? defaultSourceLabelForClient("db_imports"),
            disclaimer:
              "Historical client/broker codes for ranking aids only. Not legally verified.",
          },
        };
      }
      return parseDbImportsCommercialInvoiceWorkbook(sheet.rows, {
        sourceLabel:
          options?.sourceLabel ?? defaultSourceLabelForClient("db_imports"),
      });
    },

    /**
     * Upsert client reference rows. Intended for isolated test environments
     * unless an unambiguous companyId is provided for a safe live import.
     * Does not mark rows as legally verified and never overwrites product approvals.
     */
    async importReferences(
      input: ImportClientHtsReferencesInput,
    ): Promise<{
      imported: number;
      inserted: number;
      updated: number;
      duplicates: number;
      conflicts: number;
      data: ClientHtsReference[];
    }> {
      await ensureCompany(input.companyId);
      const now = new Date();
      let imported = 0;
      let inserted = 0;
      let updated = 0;
      let duplicates = 0;
      let conflicts = 0;
      const saved: ClientHtsReference[] = [];

      for (const row of input.rows) {
        const normalizedProductName = normalizeClientProductName(row.productName);
        // Empty string (not SQL NULL) so unique indexes/upserts stay deterministic.
        const normalizedCountryOfOrigin =
          normalizeClientCountry(row.countryOfOrigin) ?? "";
        const normalizedProductCode = normalizeClientProductCode(row.productCode);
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
          productCode: row.productCode?.trim() || null,
          normalizedProductCode,
          componentContents: row.componentContents?.trim() || null,
          parentProductCode: row.parentProductCode?.trim() || null,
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

        const existing = await findExistingKey({
          companyId: payload.companyId,
          normalizedProductName: payload.normalizedProductName,
          normalizedCountryOfOrigin: payload.normalizedCountryOfOrigin,
          normalizedProductCode: payload.normalizedProductCode,
          normalizedReferenceHts: payload.normalizedReferenceHts,
        });

        if (isPostgresProvider()) {
          const pool = getAppPostgresPool();
          const id = existing?.id ?? createId();
          const result = await pool.query<PgClientHtsRow>(
            `INSERT INTO client_hts_references (
               id, company_id, product_name, normalized_product_name,
               country_of_origin, normalized_country_of_origin,
               product_code, normalized_product_code,
               component_contents, parent_product_code,
               reference_hts_code, normalized_reference_hts,
               document_hts_code, modified_hts_code, declarations_needed,
               source_label, source_row_number, has_internal_conflict,
               legally_verified, notes, created_at, updated_at
             ) VALUES (
               $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,0,$19,$20,$20
             )
             ON CONFLICT (company_id, normalized_product_name, normalized_country_of_origin, normalized_product_code, normalized_reference_hts)
             DO UPDATE SET
               product_name = EXCLUDED.product_name,
               country_of_origin = EXCLUDED.country_of_origin,
               product_code = EXCLUDED.product_code,
               component_contents = EXCLUDED.component_contents,
               parent_product_code = EXCLUDED.parent_product_code,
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
              payload.productCode,
              payload.normalizedProductCode,
              payload.componentContents,
              payload.parentProductCode,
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
            if (existing) {
              duplicates += 1;
              updated += 1;
            } else {
              inserted += 1;
            }
          }
          continue;
        }

        if (existing) {
          await database
            .update(clientHtsReferences)
            .set(payload)
            .where(eq(clientHtsReferences.id, existing.id));
          const refreshed = await database
            .select()
            .from(clientHtsReferences)
            .where(eq(clientHtsReferences.id, existing.id))
            .limit(1);
          if (refreshed[0]) saved.push(mapRow(refreshed[0]));
          duplicates += 1;
          updated += 1;
        } else {
          const id = createId();
          await database.insert(clientHtsReferences).values({
            id,
            ...payload,
            createdAt: now,
          });
          const insertedRow = await database
            .select()
            .from(clientHtsReferences)
            .where(eq(clientHtsReferences.id, id))
            .limit(1);
          if (insertedRow[0]) saved.push(mapRow(insertedRow[0]));
          inserted += 1;
        }
        imported += 1;
      }

      return { imported, inserted, updated, duplicates, conflicts, data: saved };
    },

    async previewAndOptionallyImport(input: {
      buffer: Buffer;
      clientKey: "db_imports" | "jt_computers" | "generic";
      companyId?: string | null;
      sourceLabel?: string | null;
      apply?: boolean;
      allowLiveImportWithoutMapping?: boolean;
    }): Promise<{
      mapping: ClientHtsCompanyMappingResult;
      preview: ClientHtsWorkbookParseResult;
      importResult: {
        imported: number;
        inserted: number;
        updated: number;
        duplicates: number;
        conflicts: number;
        data: ClientHtsReference[];
      } | null;
      applied: boolean;
      blockedReason: string | null;
    }> {
      const mapping = await this.mapClientCompany(
        input.clientKey,
        input.clientKey === "db_imports"
          ? "DB Imports"
          : input.clientKey === "jt_computers"
            ? "JT Computers"
            : undefined,
      );
      const sourceLabel =
        input.sourceLabel?.trim() ||
        defaultSourceLabelForClient(input.clientKey);
      const preview =
        input.clientKey === "db_imports"
          ? this.parseDbImportsWorkbook(input.buffer, { sourceLabel })
          : {
              sourceLabel,
              rows: [],
              acceptedRows: [],
              excluded: [],
              duplicates: [],
              flagged: [],
              summary: {
                accepted: 0,
                excluded: 0,
                duplicates: 0,
                flagged: 0,
                totalSourceRows: 0,
                productLineRows: 0,
                sourceLabel,
                disclaimer:
                  "Workbook parser for this client key is not implemented in preview; supply rows via JSON import.",
              },
            };

      if (!input.apply) {
        return {
          mapping,
          preview,
          importResult: null,
          applied: false,
          blockedReason: null,
        };
      }

      const companyId = input.companyId?.trim() || mapping.matchedCompanyId;
      if (!companyId) {
        return {
          mapping,
          preview,
          importResult: null,
          applied: false,
          blockedReason:
            mapping.status === "ambiguous"
              ? "Company mapping is ambiguous; choose an explicit companyId."
              : "Company mapping not found; create/select the company before live import.",
        };
      }

      if (
        mapping.status !== "matched" &&
        !input.companyId?.trim() &&
        !input.allowLiveImportWithoutMapping
      ) {
        return {
          mapping,
          preview,
          importResult: null,
          applied: false,
          blockedReason:
            "Refusing live import without unambiguous company mapping or explicit companyId.",
        };
      }

      if (preview.acceptedRows.length === 0) {
        return {
          mapping,
          preview,
          importResult: null,
          applied: false,
          blockedReason: "No accepted reference rows to import.",
        };
      }

      const importResult = await this.importReferences({
        companyId,
        sourceLabel,
        rows: preview.acceptedRows,
      });

      return {
        mapping,
        preview,
        importResult,
        applied: true,
        blockedReason: null,
      };
    },
  };
}

export const clientHtsReferencesService = createClientHtsReferencesService();
