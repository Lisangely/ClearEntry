import {
  createComparisonSchema,
  updateComparisonResultSchema,
  type ComparisonSummary,
  type CreateComparisonInput,
  type DocumentComparison,
  type DocumentComparisonResult,
  type ExtractedInvoice,
  type ExtractedPackingList,
  type PackingLine,
  type UpdateComparisonResultInput,
} from "@clearentry/shared";
import { and, desc, eq } from "drizzle-orm";
import {
  type Database,
  db as defaultDb,
} from "../../database/client";
import { createId } from "../../database/ids";
import {
  isPostgresProvider,
  requireEpochMs,
} from "../../database/postgres/pool";
import {
  documentComparisonResults,
  documentComparisons,
  documentExtractions,
  documents,
  shipments,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import {
  buildDocumentComparison,
  compareHeaderFields,
} from "./matching-engine";
import {
  findActiveComparisonPostgres,
  getComparisonByIdPostgres,
  insertComparisonWithResultsPostgres,
  listComparisonResultsPostgres,
  listComparisonsForShipmentPostgres,
  loadApprovedExtractionPostgres,
  markPairComparisonsOutdatedPostgres,
  requireShipmentPostgres,
  getComparisonResultByIdPostgres,
  updateComparisonResultPostgres,
} from "./comparisons.postgres";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function mapResult(
  row: typeof documentComparisonResults.$inferSelect,
): DocumentComparisonResult {
  return {
    id: row.id,
    comparisonId: row.comparisonId,
    invoiceLineKey: row.invoiceLineKey,
    packingListLineKey: row.packingListLineKey,
    sku: row.sku,
    productLabel: row.productLabel,
    invoiceQuantity: row.invoiceQuantity,
    packingListQuantity: row.packingListQuantity,
    quantityDifference: row.quantityDifference,
    invoiceUnitOfMeasure: row.invoiceUnitOfMeasure,
    packingListUnitOfMeasure: row.packingListUnitOfMeasure,
    invoiceDescription: row.invoiceDescription,
    packingListDescription: row.packingListDescription,
    invoiceCountryOfOrigin: row.invoiceCountryOfOrigin,
    packingListCountryOfOrigin: row.packingListCountryOfOrigin,
    matchStatus: row.matchStatus as DocumentComparisonResult["matchStatus"],
    discrepancyCodes: parseJson<string[]>(row.discrepancyCodesJson, []),
    details: row.details,
    reviewStatus:
      row.reviewStatus as DocumentComparisonResult["reviewStatus"],
    reviewNotes: row.reviewNotes,
    reviewedAt: toIso(row.reviewedAt),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
  };
}

function mapComparison(
  row: typeof documentComparisons.$inferSelect,
  meta: {
    invoiceFilename: string;
    packingListFilename: string;
    invoiceApprovedAt: Date | number | null;
    packingListApprovedAt: Date | number | null;
  },
  results?: DocumentComparisonResult[],
): DocumentComparison {
  return {
    id: row.id,
    shipmentId: row.shipmentId,
    invoiceDocumentId: row.invoiceDocumentId,
    packingListDocumentId: row.packingListDocumentId,
    invoiceExtractionId: row.invoiceExtractionId,
    packingListExtractionId: row.packingListExtractionId,
    status: row.status as DocumentComparison["status"],
    summary: parseJson<ComparisonSummary>(row.summaryJson, {
      totalCompared: 0,
      matched: 0,
      discrepancies: 0,
      missing: 0,
      unexpected: 0,
      requiresReview: 0,
      notComparable: 0,
    }),
    invoiceFilename: meta.invoiceFilename,
    packingListFilename: meta.packingListFilename,
    invoiceApprovedAt: toIso(meta.invoiceApprovedAt),
    packingListApprovedAt: toIso(meta.packingListApprovedAt),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
    results,
  };
}

type ExtractionLike = {
  invoiceNumber: string | null;
  invoiceDate: string | null;
  supplier: string | null;
  consignee: string | null;
  currency: string | null;
  countryOfOrigin: string | null;
  invoiceTotalMinor: number | null;
  linesJson: string;
  packingListNumber: string | null;
  packingListDate: string | null;
  shipmentReference: string | null;
  totalPackages: number | null;
  totalGrossWeight: number | null;
  totalNetWeight: number | null;
  weightUnit: string | null;
};

function invoiceFromExtraction(
  row: typeof documentExtractions.$inferSelect | ExtractionLike,
): ExtractedInvoice {
  return {
    invoiceNumber: row.invoiceNumber,
    invoiceDate: row.invoiceDate,
    supplier: row.supplier,
    consignee: row.consignee,
    currency: row.currency,
    countryOfOrigin: row.countryOfOrigin,
    invoiceTotal:
      row.invoiceTotalMinor == null ? null : row.invoiceTotalMinor / 100,
    lines: parseJson(row.linesJson, []),
  };
}

function packingFromExtraction(
  row: typeof documentExtractions.$inferSelect | ExtractionLike,
): ExtractedPackingList {
  return {
    packingListNumber: row.packingListNumber,
    packingListDate: row.packingListDate,
    supplier: row.supplier,
    consignee: row.consignee,
    shipmentReference: row.shipmentReference,
    countryOfOrigin: row.countryOfOrigin,
    totalPackages: row.totalPackages,
    totalGrossWeight: row.totalGrossWeight,
    totalNetWeight: row.totalNetWeight,
    weightUnit: row.weightUnit,
    lines: parseJson<PackingLine[]>(row.linesJson, []),
  };
}

export function createComparisonsService(options?: { database?: Database }) {
  const database = options?.database ?? defaultDb;

  async function requireShipment(shipmentId: string) {
    const rows = await database
      .select({ id: shipments.id })
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .limit(1);
    if (!rows[0]) {
      throw new HttpError(404, "Shipment not found");
    }
  }

  async function loadApprovedExtraction(documentId: string, shipmentId: string) {
    const documentRows = await database
      .select()
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.shipmentId, shipmentId)))
      .limit(1);
    const document = documentRows[0];
    if (!document) {
      throw new HttpError(404, "Document not found on this shipment");
    }

    const extractionRows = await database
      .select()
      .from(documentExtractions)
      .where(
        and(
          eq(documentExtractions.documentId, documentId),
          eq(documentExtractions.status, "approved"),
        ),
      )
      .orderBy(desc(documentExtractions.importedAt), desc(documentExtractions.updatedAt))
      .limit(1);
    const extraction = extractionRows[0];
    if (!extraction) {
      throw new HttpError(
        400,
        "Selected document does not have an approved extraction review",
      );
    }

    return { document, extraction };
  }

  return {
    async listForShipment(shipmentId: string) {
      if (isPostgresProvider()) {
        return { data: await listComparisonsForShipmentPostgres(shipmentId) };
      }

      await requireShipment(shipmentId);
      const rows = await database
        .select({
          comparison: documentComparisons,
          invoiceFilename: documents.originalFilename,
        })
        .from(documentComparisons)
        .innerJoin(
          documents,
          eq(documents.id, documentComparisons.invoiceDocumentId),
        )
        .where(eq(documentComparisons.shipmentId, shipmentId))
        .orderBy(desc(documentComparisons.createdAt));

      const packingDocs = await database
        .select({
          id: documents.id,
          originalFilename: documents.originalFilename,
        })
        .from(documents)
        .where(eq(documents.shipmentId, shipmentId));
      const packingNameById = Object.fromEntries(
        packingDocs.map((doc) => [doc.id, doc.originalFilename]),
      );

      const extractionIds = rows.flatMap((row) => [
        row.comparison.invoiceExtractionId,
        row.comparison.packingListExtractionId,
      ]);
      const extractions =
        extractionIds.length === 0
          ? []
          : await database
              .select({
                id: documentExtractions.id,
                importedAt: documentExtractions.importedAt,
              })
              .from(documentExtractions);

      const importedAtById = Object.fromEntries(
        extractions.map((row) => [row.id, row.importedAt]),
      );

      return {
        data: rows.map((row) =>
          mapComparison(
            row.comparison,
            {
              invoiceFilename: row.invoiceFilename,
              packingListFilename:
                packingNameById[row.comparison.packingListDocumentId] ??
                "Packing list",
              invoiceApprovedAt:
                importedAtById[row.comparison.invoiceExtractionId] ?? null,
              packingListApprovedAt:
                importedAtById[row.comparison.packingListExtractionId] ?? null,
            },
          ),
        ),
      };
    },

    async getById(id: string) {
      if (isPostgresProvider()) {
        return { data: await getComparisonByIdPostgres(id) };
      }

      const rows = await database
        .select({
          comparison: documentComparisons,
          invoiceFilename: documents.originalFilename,
        })
        .from(documentComparisons)
        .innerJoin(
          documents,
          eq(documents.id, documentComparisons.invoiceDocumentId),
        )
        .where(eq(documentComparisons.id, id))
        .limit(1);
      const row = rows[0];
      if (!row) {
        throw new HttpError(404, "Comparison not found");
      }

      const packingDoc = await database
        .select({ originalFilename: documents.originalFilename })
        .from(documents)
        .where(eq(documents.id, row.comparison.packingListDocumentId))
        .limit(1);

      const invoiceExtraction = await database
        .select({ importedAt: documentExtractions.importedAt })
        .from(documentExtractions)
        .where(eq(documentExtractions.id, row.comparison.invoiceExtractionId))
        .limit(1);
      const packingExtraction = await database
        .select({ importedAt: documentExtractions.importedAt })
        .from(documentExtractions)
        .where(
          eq(documentExtractions.id, row.comparison.packingListExtractionId),
        )
        .limit(1);

      const results = await database
        .select()
        .from(documentComparisonResults)
        .where(eq(documentComparisonResults.comparisonId, id));

      return {
        data: mapComparison(
          row.comparison,
          {
            invoiceFilename: row.invoiceFilename,
            packingListFilename:
              packingDoc[0]?.originalFilename ?? "Packing list",
            invoiceApprovedAt: invoiceExtraction[0]?.importedAt ?? null,
            packingListApprovedAt: packingExtraction[0]?.importedAt ?? null,
          },
          results.map(mapResult),
        ),
      };
    },

    async listResults(comparisonId: string) {
      if (isPostgresProvider()) {
        return { data: await listComparisonResultsPostgres(comparisonId) };
      }

      await this.getById(comparisonId);
      const results = await database
        .select()
        .from(documentComparisonResults)
        .where(eq(documentComparisonResults.comparisonId, comparisonId));
      return { data: results.map(mapResult) };
    },

    async create(shipmentId: string, input: CreateComparisonInput) {
      const parsed = createComparisonSchema.parse(input);

      if (isPostgresProvider()) {
        await requireShipmentPostgres(shipmentId);

        if (parsed.invoiceDocumentId === parsed.packingListDocumentId) {
          throw new HttpError(
            400,
            "Select different Commercial Invoice and Packing List documents",
          );
        }

        const invoice = await loadApprovedExtractionPostgres(
          parsed.invoiceDocumentId,
          shipmentId,
        );
        const packing = await loadApprovedExtractionPostgres(
          parsed.packingListDocumentId,
          shipmentId,
        );

        if (invoice.document.documentType !== "commercial_invoice") {
          throw new HttpError(
            400,
            "Invoice selection must be a Commercial Invoice",
          );
        }
        if (packing.document.documentType !== "packing_list") {
          throw new HttpError(400, "Packing list selection must be a Packing List");
        }
        if (invoice.extraction.extractionKind !== "commercial_invoice") {
          throw new HttpError(400, "Invoice extraction kind is invalid");
        }
        if (packing.extraction.extractionKind !== "packing_list") {
          throw new HttpError(400, "Packing list extraction kind is invalid");
        }

        const existingActiveId = await findActiveComparisonPostgres({
          shipmentId,
          invoiceDocumentId: parsed.invoiceDocumentId,
          packingListDocumentId: parsed.packingListDocumentId,
          invoiceExtractionId: invoice.extraction.id,
          packingListExtractionId: packing.extraction.id,
        });
        if (existingActiveId) {
          return this.getById(existingActiveId);
        }

        const nowMs = Date.now();
        await markPairComparisonsOutdatedPostgres({
          shipmentId,
          invoiceDocumentId: parsed.invoiceDocumentId,
          packingListDocumentId: parsed.packingListDocumentId,
          nowMs,
        });

        const invoiceData = invoiceFromExtraction(invoice.extraction);
        const packingData = packingFromExtraction(packing.extraction);
        const built = buildDocumentComparison(invoiceData, packingData);
        const headerRows = compareHeaderFields(invoiceData, packingData);
        const allResults = [...headerRows, ...built.results];
        const summary: ComparisonSummary = {
          totalCompared: allResults.length,
          matched: allResults.filter((row) => row.matchStatus === "matched")
            .length,
          discrepancies: allResults.filter(
            (row) => row.matchStatus === "mismatch",
          ).length,
          missing: allResults.filter((row) => row.matchStatus === "missing")
            .length,
          unexpected: allResults.filter((row) => row.matchStatus === "unexpected")
            .length,
          requiresReview: allResults.filter(
            (row) => row.matchStatus === "requires_review",
          ).length,
          notComparable: allResults.filter(
            (row) => row.matchStatus === "not_comparable",
          ).length,
        };

        const comparisonId = createId();
        await insertComparisonWithResultsPostgres({
          comparisonId,
          shipmentId,
          invoiceDocumentId: parsed.invoiceDocumentId,
          packingListDocumentId: parsed.packingListDocumentId,
          invoiceExtractionId: invoice.extraction.id,
          packingListExtractionId: packing.extraction.id,
          summaryJson: JSON.stringify(summary),
          nowMs,
          results: allResults.map((result) => ({
            invoiceLineKey: result.invoiceLineKey,
            packingListLineKey: result.packingListLineKey,
            sku: result.sku,
            productLabel: result.productLabel,
            invoiceQuantity: result.invoiceQuantity,
            packingListQuantity: result.packingListQuantity,
            quantityDifference: result.quantityDifference,
            invoiceUnitOfMeasure: result.invoiceUnitOfMeasure,
            packingListUnitOfMeasure: result.packingListUnitOfMeasure,
            invoiceDescription: result.invoiceDescription,
            packingListDescription: result.packingListDescription,
            invoiceCountryOfOrigin: result.invoiceCountryOfOrigin,
            packingListCountryOfOrigin: result.packingListCountryOfOrigin,
            matchStatus: result.matchStatus,
            discrepancyCodes: result.discrepancyCodes,
            details: result.details,
          })),
        });

        return this.getById(comparisonId);
      }

      await requireShipment(shipmentId);

      if (parsed.invoiceDocumentId === parsed.packingListDocumentId) {
        throw new HttpError(
          400,
          "Select different Commercial Invoice and Packing List documents",
        );
      }

      const invoice = await loadApprovedExtraction(
        parsed.invoiceDocumentId,
        shipmentId,
      );
      const packing = await loadApprovedExtraction(
        parsed.packingListDocumentId,
        shipmentId,
      );

      if (invoice.document.documentType !== "commercial_invoice") {
        throw new HttpError(400, "Invoice selection must be a Commercial Invoice");
      }
      if (packing.document.documentType !== "packing_list") {
        throw new HttpError(400, "Packing list selection must be a Packing List");
      }
      if (invoice.extraction.extractionKind !== "commercial_invoice") {
        throw new HttpError(400, "Invoice extraction kind is invalid");
      }
      if (packing.extraction.extractionKind !== "packing_list") {
        throw new HttpError(400, "Packing list extraction kind is invalid");
      }

      const existingActive = await database
        .select({ id: documentComparisons.id })
        .from(documentComparisons)
        .where(
          and(
            eq(documentComparisons.shipmentId, shipmentId),
            eq(documentComparisons.invoiceDocumentId, parsed.invoiceDocumentId),
            eq(
              documentComparisons.packingListDocumentId,
              parsed.packingListDocumentId,
            ),
            eq(
              documentComparisons.invoiceExtractionId,
              invoice.extraction.id,
            ),
            eq(
              documentComparisons.packingListExtractionId,
              packing.extraction.id,
            ),
            eq(documentComparisons.status, "active"),
          ),
        )
        .limit(1);

      if (existingActive[0]) {
        return this.getById(existingActive[0].id);
      }

      await database
        .update(documentComparisons)
        .set({ status: "outdated", updatedAt: new Date() })
        .where(
          and(
            eq(documentComparisons.shipmentId, shipmentId),
            eq(documentComparisons.invoiceDocumentId, parsed.invoiceDocumentId),
            eq(
              documentComparisons.packingListDocumentId,
              parsed.packingListDocumentId,
            ),
            eq(documentComparisons.status, "active"),
          ),
        );

      const invoiceData = invoiceFromExtraction(invoice.extraction);
      const packingData = packingFromExtraction(packing.extraction);
      const built = buildDocumentComparison(invoiceData, packingData);
      const headerRows = compareHeaderFields(invoiceData, packingData);
      const allResults = [...headerRows, ...built.results];
      const summary: ComparisonSummary = {
        totalCompared: allResults.length,
        matched: allResults.filter((row) => row.matchStatus === "matched")
          .length,
        discrepancies: allResults.filter((row) => row.matchStatus === "mismatch")
          .length,
        missing: allResults.filter((row) => row.matchStatus === "missing")
          .length,
        unexpected: allResults.filter((row) => row.matchStatus === "unexpected")
          .length,
        requiresReview: allResults.filter(
          (row) => row.matchStatus === "requires_review",
        ).length,
        notComparable: allResults.filter(
          (row) => row.matchStatus === "not_comparable",
        ).length,
      };

      const comparisonId = createId();
      const now = new Date();
      await database.insert(documentComparisons).values({
        id: comparisonId,
        shipmentId,
        invoiceDocumentId: parsed.invoiceDocumentId,
        packingListDocumentId: parsed.packingListDocumentId,
        invoiceExtractionId: invoice.extraction.id,
        packingListExtractionId: packing.extraction.id,
        status: "active",
        summaryJson: JSON.stringify(summary),
        createdAt: now,
        updatedAt: now,
      });

      for (const result of allResults) {
        await database.insert(documentComparisonResults).values({
          id: createId(),
          comparisonId,
          invoiceLineKey: result.invoiceLineKey,
          packingListLineKey: result.packingListLineKey,
          sku: result.sku,
          productLabel: result.productLabel,
          invoiceQuantity: result.invoiceQuantity,
          packingListQuantity: result.packingListQuantity,
          quantityDifference: result.quantityDifference,
          invoiceUnitOfMeasure: result.invoiceUnitOfMeasure,
          packingListUnitOfMeasure: result.packingListUnitOfMeasure,
          invoiceDescription: result.invoiceDescription,
          packingListDescription: result.packingListDescription,
          invoiceCountryOfOrigin: result.invoiceCountryOfOrigin,
          packingListCountryOfOrigin: result.packingListCountryOfOrigin,
          matchStatus: result.matchStatus,
          discrepancyCodesJson: JSON.stringify(result.discrepancyCodes),
          details: result.details,
          reviewStatus: "open",
          reviewNotes: null,
          createdAt: now,
          updatedAt: now,
        });
      }

      return this.getById(comparisonId);
    },

    async updateResult(resultId: string, input: UpdateComparisonResultInput) {
      const parsed = updateComparisonResultSchema.parse(input);

      if (isPostgresProvider()) {
        const existing = await getComparisonResultByIdPostgres(resultId);
        const nowMs = Date.now();
        const nextStatus = parsed.reviewStatus ?? existing.review_status;
        const data = await updateComparisonResultPostgres(resultId, {
          reviewStatus: nextStatus,
          reviewNotes:
            parsed.reviewNotes !== undefined
              ? parsed.reviewNotes
              : existing.review_notes,
          reviewedAt:
            nextStatus === "open"
              ? null
              : (existing.reviewed_at == null
                  ? nowMs
                  : requireEpochMs(existing.reviewed_at)),
          nowMs,
        });
        return { data };
      }

      const rows = await database
        .select()
        .from(documentComparisonResults)
        .where(eq(documentComparisonResults.id, resultId))
        .limit(1);
      const existing = rows[0];
      if (!existing) {
        throw new HttpError(404, "Comparison result not found");
      }

      const now = new Date();
      const nextStatus = parsed.reviewStatus ?? existing.reviewStatus;
      await database
        .update(documentComparisonResults)
        .set({
          reviewStatus: nextStatus,
          reviewNotes:
            parsed.reviewNotes !== undefined
              ? parsed.reviewNotes
              : existing.reviewNotes,
          reviewedAt:
            nextStatus === "open"
              ? null
              : existing.reviewedAt ?? now,
          updatedAt: now,
        })
        .where(eq(documentComparisonResults.id, resultId));

      const updated = await database
        .select()
        .from(documentComparisonResults)
        .where(eq(documentComparisonResults.id, resultId))
        .limit(1);
      return { data: mapResult(updated[0]!) };
    },
  };
}

export const comparisonsService = createComparisonsService();
