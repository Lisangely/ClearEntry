import type { DatabaseSync } from "node:sqlite";
import { and, desc, eq, or } from "drizzle-orm";
import {
  allocateUniqueSkus,
  buildExtractionValidation,
  buildPackingListValidation,
  classificationAttributesFromExtractedLine,
  emptyPackingList,
  hasBlockingValidationErrors,
  isProductLineExtractionKind,
  packingRequiredMissing,
  productDescriptionFromExtractedLine,
  productNameFromExtractedLine,
  resolveExtractedLineAmounts,
  toMinorUnits,
  type ExtractedInvoice,
  type ExtractedLine,
  type ExtractedPackingList,
  type ExtractedTransportDocument,
  type ImportExtractionInput,
  type PackingLine,
  type RejectExtractionInput,
  type UpdateExtractionDraftInput,
  type UpdatePackingListDraftInput,
  type UpdateTransportDraftInput,
  emptyTransportDocument,
} from "@clearentry/shared";
import {
  type Database,
  db as defaultDb,
  sqlite as defaultSqlite,
} from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import {
  documentComparisons,
  documentExtractions,
  documents,
  productClassificationAttributes,
  products,
  shipments,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { lookupHtsCode } from "./parsers/decimal-divide";
import { prepareImportedProductClassification } from "../hts/hts-import-classification";
import { createContinuousLearningService } from "../hts/continuous-learning.service";
import { createLayoutFingerprintService } from "../hts/layout-fingerprint.service";
import { documentKindFromExtraction } from "../hts/layout-fingerprint";
import { runSqliteTransactionAsync } from "../../lib/sqlite-transaction";
import {
  createDocumentStorage,
  getDocumentStorage,
} from "../../storage";
import type { ObjectStorage } from "../../storage/object-storage";
import { getShipmentProductTotals } from "../products/products.totals";
import { mapExtraction } from "./extractions.mapper";
import {
  findDocumentRowPostgres,
  findExtractionRowPostgres,
  findLatestExtractionForDocumentPostgres,
  findProductIdsBySourceExtractionPostgres,
  findShipmentCurrencyPostgres,
  insertClassificationAttributesBatchPostgres,
  insertExtractionPostgres,
  insertProductsBatchPostgres,
  listExtractionsForDocumentPostgres,
  listSkusForShipmentPostgres,
  markComparisonsOutdatedPostgres,
  PRODUCT_INSERT_BATCH_SIZE,
  type ProductInsertRow,
  updateExtractionPostgres,
} from "./extractions.postgres";
import { createLocalDeterministicProvider } from "./providers/local-deterministic";
import type { ExtractionProvider } from "./providers/types";
import { createProductComplianceScreeningService } from "../product-compliance/product-compliance.service";
import { createProductWebResearchService } from "../hts/product-web-research.service";
import { createHtsAssignedValidationService } from "../hts/hts-assigned-validation.service";
import { requiredMissing } from "./parsers/tabular-invoice";
import {
  listSourceProductsForDocument,
  productSnapshot,
  sourceRowIdentity,
  updateSourceProductFromImport,
  wasManuallyCorrected,
  type ExistingSourceProduct,
} from "./source-row-identity";

function normalizeOptional(value: string | null | undefined) {
  if (value == null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Invoice currency defaults to USD when absent/empty. */
function normalizeInvoiceCurrency(value: string | null | undefined) {
  const trimmed = normalizeOptional(value);
  return trimmed ? trimmed.toUpperCase() : "USD";
}

function withRecalculatedLines(lines: ExtractedLine[]): ExtractedLine[] {
  return lines.map((line) => {
    const amounts = resolveExtractedLineAmounts(line);
    return {
      ...line,
      selected: line.selected !== false,
      manuallyEdited: Boolean(line.manuallyEdited),
      quantity: amounts.quantity,
      unitPrice: amounts.unitPrice,
      // Ext.Bid / extended value stays the source amount when unit price was derived.
      lineTotal: line.unitPriceDerived ? (line.lineTotal ?? amounts.lineTotal) : amounts.lineTotal,
    };
  });
}

function yieldEventLoop() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

const importLocks = new Map<string, Promise<void>>();

async function withImportLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = importLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => gate);
  importLocks.set(key, chained);
  await previous.catch(() => undefined);
  try {
    return await run();
  } finally {
    release();
    if (importLocks.get(key) === chained) importLocks.delete(key);
  }
}

function isSourceIdentityConflict(error: unknown) {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    message.includes("products_source_row_identity_uidx") ||
    message.includes("duplicate key") ||
    message.includes("unique constraint")
  );
}

async function insertProductsInBatches(
  database: Database,
  rows: ProductInsertRow[],
  attributeRows: Array<{
    productId: string;
    attributesJson: string;
    updatedAt: Date;
  }>,
) {
  if (isPostgresProvider()) {
    const pool = (await import("../../database/postgres/pool")).getAppPostgresPool();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const row of rows) {
        await client.query(
          `INSERT INTO products (
            id, shipment_id, sku, product_name, description, hts_code, country_of_origin,
            quantity, unit_of_measure, unit_price, gross_weight, net_weight, notes,
            source_document_id, source_extraction_id, source_line_key,
            source_worksheet_name, source_worksheet_index, source_row_number,
            source_original_name, source_original_description, source_original_quantity,
            source_extended_value, source_country_of_origin, source_tariff_code,
            document_hts_code, document_hts_lookup, import_operation_id, unit_price_derived, sku_generated,
            imported_snapshot_json, created_at, updated_at
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
            $21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33
          )
          ON CONFLICT (shipment_id, source_document_id, source_worksheet_index, source_row_number)
          WHERE source_document_id IS NOT NULL
            AND source_row_number IS NOT NULL
            AND source_worksheet_index IS NOT NULL
          DO NOTHING`,
          [
            row.id,
            row.shipmentId,
            row.sku,
            row.productName,
            row.description,
            row.htsCode,
            row.countryOfOrigin,
            row.quantity,
            row.unitOfMeasure,
            row.unitPrice,
            row.grossWeight,
            row.netWeight,
            row.notes,
            row.sourceDocumentId,
            row.sourceExtractionId,
            row.sourceLineKey,
            row.sourceWorksheetName ?? null,
            row.sourceWorksheetIndex ?? null,
            row.sourceRowNumber ?? null,
            row.sourceOriginalName ?? null,
            row.sourceOriginalDescription ?? null,
            row.sourceOriginalQuantity ?? null,
            row.sourceExtendedValue ?? null,
            row.sourceCountryOfOrigin ?? null,
            row.sourceTariffCode ?? null,
            row.documentHtsCode ?? null,
            row.documentHtsLookup ?? null,
            row.importOperationId ?? null,
            row.unitPriceDerived ?? null,
            row.skuGenerated ?? null,
            row.importedSnapshotJson ?? null,
            row.createdAt.getTime(),
            row.updatedAt.getTime(),
          ],
        );
      }
      for (const attribute of attributeRows) {
        const exists = await client.query<{ id: string }>(
          `SELECT id FROM products WHERE id = $1 LIMIT 1`,
          [attribute.productId],
        );
        if (!exists.rows[0]) continue;
        await client.query(
          `INSERT INTO product_classification_attributes (product_id, attributes_json, updated_at)
           VALUES ($1, $2, $3)
           ON CONFLICT (product_id) DO UPDATE
           SET attributes_json = EXCLUDED.attributes_json,
               updated_at = EXCLUDED.updated_at`,
          [attribute.productId, attribute.attributesJson, attribute.updatedAt.getTime()],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  // SQLite path stays sequential inside the caller's transaction — no yield.
  for (const row of rows) {
    try {
      await database.insert(products).values(row);
    } catch (error) {
      if (!isSourceIdentityConflict(error)) throw error;
    }
  }
  for (const attribute of attributeRows) {
    const existing = await database
      .select({ id: products.id })
      .from(products)
      .where(eq(products.id, attribute.productId))
      .limit(1);
    if (!existing[0]) continue;
    await database.insert(productClassificationAttributes).values({
      productId: attribute.productId,
      attributesJson: attribute.attributesJson,
      updatedAt: attribute.updatedAt,
    });
  }
}

/**
 * Compliance + HTS research after approve must not block the HTTP response
 * (Free healthcheck ~5s). Stagger work so the event loop stays responsive.
 * Extra delay on Free avoids OOM when approve lands beside a large HTS import.
 */
function schedulePostImportBackground(
  productIds: string[],
  options: {
    screenProductsByIds: (ids: string[]) => Promise<void>;
    scheduleResearch: (productId: string) => void;
    scheduleHtsValidation: (productId: string) => void;
  },
) {
  if (productIds.length === 0) return;
  setImmediate(() => {
    void (async () => {
      try {
        for (let index = 0; index < productIds.length; index += 1) {
          const productId = productIds[index]!;
          try {
            await options.screenProductsByIds([productId]);
          } catch {
            // Advisory screening must not fail import.
          }
          options.scheduleResearch(productId);
          options.scheduleHtsValidation(productId);
          await yieldEventLoop();
          // Pace background fan-out on large packing-list imports.
          if (index > 0 && index % 10 === 0) {
            await new Promise<void>((resolve) => setTimeout(resolve, 25));
          }
        }
      } catch {
        // Never surface background post-import failures.
      }
    })();
  });
}

function withPackingLines(lines: PackingLine[]): PackingLine[] {
  return lines.map((line) => ({
    ...line,
    selected: line.selected !== false,
    manuallyEdited: Boolean(line.manuallyEdited),
    unitPrice: line.unitPrice ?? null,
    // Preserve Ext.Bid / extended value from customs schedules and edits.
    // Never wipe OCR or manually entered line totals on save/extract.
    lineTotal: line.lineTotal ?? null,
    countryOfOrigin: line.countryOfOrigin ?? null,
    documentHtsCode: line.documentHtsCode ?? null,
    fdaReference: line.fdaReference ?? null,
    productName: line.productName ?? null,
    packages: line.packages ?? null,
    grossWeight: line.grossWeight ?? null,
    netWeight: line.netWeight ?? null,
    dimensions: line.dimensions ?? null,
    packageReferences: line.packageReferences ?? null,
  }));
}

async function markComparisonsOutdatedForDocuments(
  database: Database,
  documentIds: string[],
) {
  if (documentIds.length === 0) {
    return;
  }
  if (isPostgresProvider()) {
    await markComparisonsOutdatedPostgres(documentIds);
    return;
  }
  await database
    .update(documentComparisons)
    .set({
      status: "outdated",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(documentComparisons.status, "active"),
        or(
          ...documentIds.flatMap((documentId) => [
            eq(documentComparisons.invoiceDocumentId, documentId),
            eq(documentComparisons.packingListDocumentId, documentId),
          ]),
        ),
      ),
    );
}

export function createExtractionsService(options?: {
  database?: Database;
  storage?: ObjectStorage;
  provider?: ExtractionProvider;
  sqlite?: DatabaseSync;
}) {
  const database = options?.database ?? defaultDb;
  const storage = options?.storage ?? getDocumentStorage();
  const provider = options?.provider ?? createLocalDeterministicProvider();
  const sqliteHandle = options?.sqlite ?? defaultSqlite;
  const compliance = createProductComplianceScreeningService({ database });
  const webResearch = createProductWebResearchService({ database });
  const assignedHtsValidation = createHtsAssignedValidationService({
    database,
  });

  async function findDocumentRow(documentId: string) {
    if (isPostgresProvider()) {
      return findDocumentRowPostgres(documentId);
    }
    const rows = await database
      .select({
        document: documents,
        shipmentCurrency: shipments.currency,
        shipmentReference: shipments.reference,
        companyId: shipments.companyId,
      })
      .from(documents)
      .innerJoin(shipments, eq(shipments.id, documents.shipmentId))
      .where(eq(documents.id, documentId))
      .limit(1);
    return rows[0] ?? null;
  }

  async function findExtractionRow(id: string) {
    if (isPostgresProvider()) {
      return findExtractionRowPostgres(id);
    }
    const rows = await database
      .select({
        extraction: documentExtractions,
        document: {
          originalFilename: documents.originalFilename,
          mimeType: documents.mimeType,
          documentType: documents.documentType,
        },
        shipmentCurrency: shipments.currency,
      })
      .from(documentExtractions)
      .innerJoin(documents, eq(documents.id, documentExtractions.documentId))
      .innerJoin(shipments, eq(shipments.id, documentExtractions.shipmentId))
      .where(eq(documentExtractions.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  async function findLatestForDocument(documentId: string) {
    if (isPostgresProvider()) {
      return findLatestExtractionForDocumentPostgres(documentId);
    }
    const rows = await database
      .select({
        extraction: documentExtractions,
        document: {
          originalFilename: documents.originalFilename,
          mimeType: documents.mimeType,
          documentType: documents.documentType,
        },
        shipmentCurrency: shipments.currency,
      })
      .from(documentExtractions)
      .innerJoin(documents, eq(documents.id, documentExtractions.documentId))
      .innerJoin(shipments, eq(shipments.id, documentExtractions.shipmentId))
      .where(eq(documentExtractions.documentId, documentId))
      .orderBy(desc(documentExtractions.createdAt))
      .limit(1);
    return rows[0] ?? null;
  }

  async function writeExtraction(id: string, patch: Record<string, unknown>) {
    if (isPostgresProvider()) {
      await updateExtractionPostgres(id, patch);
      return;
    }
    await database
      .update(documentExtractions)
      .set(patch)
      .where(eq(documentExtractions.id, id));
  }

  function mapRow(
    row: NonNullable<Awaited<ReturnType<typeof findExtractionRow>>>,
  ) {
    return mapExtraction(
      row.extraction,
      row.document,
      row.shipmentCurrency,
    );
  }

  return {
    async extractFromDocument(documentId: string) {
      const existing = await findDocumentRow(documentId);
      if (!existing) {
        throw new HttpError(404, "Document not found");
      }

      const buffer = await storage.getObject(existing.document.storageKey);
      const shipmentRow = isPostgresProvider()
        ? await findShipmentCurrencyPostgres(existing.document.shipmentId)
        : (
            await database
              .select({
                id: shipments.id,
                currency: shipments.currency,
                companyId: shipments.companyId,
              })
              .from(shipments)
              .where(eq(shipments.id, existing.document.shipmentId))
              .limit(1)
          )[0];
      let companyLayouts:
        | Array<{ fingerprintHash: string; mapping: Record<string, string> }>
        | undefined;
      if (shipmentRow && "companyId" in shipmentRow && shipmentRow.companyId) {
        const layouts = await createLayoutFingerprintService({
          database,
        }).listForCompany(shipmentRow.companyId, {
          enabledOnly: true,
          limit: 100,
        });
        companyLayouts = layouts.map((layout) => ({
          fingerprintHash: layout.fingerprintHash,
          mapping: layout.mappingJson,
        }));
      }
      const result = await provider.extract({
        buffer,
        mimeType: existing.document.mimeType,
        originalFilename: existing.document.originalFilename,
        documentType: existing.document.documentType,
        documentId: existing.document.id,
        companyId: shipmentRow && "companyId" in shipmentRow
          ? shipmentRow.companyId
          : null,
        companyLayouts,
      });

      const id = createId();
      const now = new Date();
      const extractionKind = result.extractionKind;
      const invoice: ExtractedInvoice = {
        ...result.invoice,
        countryOfOrigin: result.invoice.countryOfOrigin ?? null,
        lines: withRecalculatedLines(result.invoice.lines),
      };
      const packingList = isProductLineExtractionKind(extractionKind)
        ? {
            ...(result.packingList ?? emptyPackingList()),
            lines: withPackingLines(result.packingList?.lines ?? []),
          }
        : null;

      const values = {
        id,
        documentId: existing.document.id,
        shipmentId: existing.document.shipmentId,
        status: result.status,
        provider: result.provider,
        format: result.format,
        extractionKind,
        invoiceNumber:
          extractionKind === "commercial_invoice"
            ? invoice.invoiceNumber
            : null,
        invoiceDate:
          extractionKind === "commercial_invoice" ? invoice.invoiceDate : null,
        supplier: isProductLineExtractionKind(extractionKind)
          ? packingList!.supplier
          : invoice.supplier,
        consignee: isProductLineExtractionKind(extractionKind)
          ? packingList!.consignee
          : invoice.consignee,
        currency:
          extractionKind === "commercial_invoice" ? invoice.currency : null,
        countryOfOrigin: isProductLineExtractionKind(extractionKind)
          ? packingList!.countryOfOrigin
          : invoice.countryOfOrigin ?? null,
        invoiceTotalMinor:
          extractionKind === "commercial_invoice" && invoice.invoiceTotal != null
            ? toMinorUnits(invoice.invoiceTotal)
            : null,
        packingListNumber: packingList?.packingListNumber ?? null,
        packingListDate: packingList?.packingListDate ?? null,
        shipmentReference: packingList?.shipmentReference ?? null,
        totalPackages: packingList?.totalPackages ?? null,
        totalGrossWeight: packingList?.totalGrossWeight ?? null,
        totalNetWeight: packingList?.totalNetWeight ?? null,
        weightUnit: packingList?.weightUnit ?? null,
        linesJson: JSON.stringify(
          isProductLineExtractionKind(extractionKind)
            ? packingList!.lines
            : invoice.lines,
        ),
        originalInvoiceJson: JSON.stringify(
          extractionKind === "commercial_invoice"
            ? invoice
            : {
                invoiceNumber: null,
                invoiceDate: null,
                supplier: null,
                consignee: null,
                currency: null,
                countryOfOrigin: null,
                invoiceTotal: null,
                lines: [],
              },
        ),
        originalPackingJson: isProductLineExtractionKind(extractionKind)
          ? JSON.stringify(packingList)
          : null,
        transportJson: result.transport
          ? JSON.stringify(result.transport)
          : null,
        originalTransportJson: result.transport
          ? JSON.stringify(result.transport)
          : null,
        jobId: null,
        modelId: result.modelId ?? null,
        detectedDocumentType: existing.document.documentType,
        confirmedDocumentType: existing.document.documentType,
        detectionMethod: "user_selected",
        detectionWarningsJson: "[]",
        processingDurationMs: result.processingDurationMs ?? null,
        textExtractionMethod: result.textExtractionMethod ?? null,
        warningsJson: JSON.stringify(result.warnings),
        errorsJson: JSON.stringify(result.errors),
        missingFieldsJson: JSON.stringify(result.missingFields),
        resultJson: JSON.stringify(result),
        rawTextExcerpt: result.rawTextExcerpt,
        manualMappingsJson: "[]",
        warningsAcknowledged: false,
        rejectedReason: null,
        importedProductIdsJson: "[]",
        createdAt: now,
        updatedAt: now,
      };

      if (isPostgresProvider()) {
        await insertExtractionPostgres(values);
      } else {
        await database.insert(documentExtractions).values(values);
      }

      const created = await findExtractionRow(id);
      if (!created) {
        throw new HttpError(500, "Extraction was not saved");
      }

      return { data: mapRow(created) };
    },

    async getById(id: string) {
      const existing = await findExtractionRow(id);
      if (!existing) {
        throw new HttpError(404, "Extraction not found");
      }
      return { data: mapRow(existing) };
    },

    async getLatestForDocument(documentId: string) {
      const document = await findDocumentRow(documentId);
      if (!document) {
        throw new HttpError(404, "Document not found");
      }
      const latest = await findLatestForDocument(documentId);
      if (!latest) {
        throw new HttpError(404, "Extraction not found");
      }
      return { data: mapRow(latest) };
    },

    async listForDocument(documentId: string) {
      const document = await findDocumentRow(documentId);
      if (!document) {
        throw new HttpError(404, "Document not found");
      }

      if (isPostgresProvider()) {
        const rows = await listExtractionsForDocumentPostgres(documentId);
        return {
          data: rows.map((row) => mapRow(row)),
        };
      }

      const rows = await database
        .select({
          extraction: documentExtractions,
          document: {
            originalFilename: documents.originalFilename,
            mimeType: documents.mimeType,
            documentType: documents.documentType,
          },
          shipmentCurrency: shipments.currency,
        })
        .from(documentExtractions)
        .innerJoin(documents, eq(documents.id, documentExtractions.documentId))
        .innerJoin(shipments, eq(shipments.id, documentExtractions.shipmentId))
        .where(eq(documentExtractions.documentId, documentId))
        .orderBy(desc(documentExtractions.createdAt));

      return {
        data: rows.map((row) => mapRow(row)),
      };
    },

    async updateDraft(
      id: string,
      input:
        | UpdateExtractionDraftInput
        | UpdatePackingListDraftInput
        | UpdateTransportDraftInput,
    ) {
      const existing = await findExtractionRow(id);
      if (!existing) {
        throw new HttpError(404, "Extraction not found");
      }

      if (
        existing.extraction.status === "approved" ||
        existing.extraction.status === "rejected"
      ) {
        throw new HttpError(
          409,
          "Approved or rejected reviews cannot be edited. Run extraction again to create a new review.",
        );
      }

      if (
        existing.extraction.status === "unsupported" ||
        existing.extraction.status === "failed"
      ) {
        throw new HttpError(
          409,
          "Failed extractions cannot be edited for review",
        );
      }

      const now = new Date();

      if (
        existing.extraction.extractionKind === "bill_of_lading" ||
        existing.extraction.extractionKind === "air_waybill" ||
        existing.extraction.extractionKind === "transport_document"
      ) {
        const transportInput = input as UpdateTransportDraftInput;
        const current = existing.extraction.transportJson
          ? (JSON.parse(
              existing.extraction.transportJson,
            ) as ExtractedTransportDocument)
          : emptyTransportDocument();
        const transport: ExtractedTransportDocument = {
          ...current,
          ...Object.fromEntries(
            Object.entries(transportInput).filter(
              ([key, value]) =>
                key !== "acknowledgeWarnings" &&
                key !== "applyToShipment" &&
                value !== undefined,
            ),
          ),
          containerNumbers:
            transportInput.containerNumbers ?? current.containerNumbers,
          sealNumbers: transportInput.sealNumbers ?? current.sealNumbers,
          mode: transportInput.mode ?? current.mode,
        };

        await writeExtraction(id, {
          supplier: transport.shipper,
          consignee: transport.consignee,
          totalPackages: transport.totalPackages,
          totalGrossWeight: transport.grossWeight,
          weightUnit: transport.weightUnit,
          transportJson: JSON.stringify(transport),
          warningsAcknowledged: Boolean(transportInput.acknowledgeWarnings),
          status:
            existing.extraction.status === "ready_for_review"
              ? "in_review"
              : existing.extraction.status,
          updatedAt: now,
        });

        const updated = await findExtractionRow(id);
        if (!updated) {
          throw new HttpError(500, "Extraction was not updated");
        }
        return { data: mapRow(updated) };
      }

      if (isProductLineExtractionKind(existing.extraction.extractionKind)) {
        const packingInput = input as UpdatePackingListDraftInput;
        const currentLines = JSON.parse(
          existing.extraction.linesJson,
        ) as PackingLine[];
        const packingList: ExtractedPackingList = {
          packingListNumber:
            packingInput.packingListNumber !== undefined
              ? normalizeOptional(packingInput.packingListNumber)
              : existing.extraction.packingListNumber,
          packingListDate:
            packingInput.packingListDate !== undefined
              ? normalizeOptional(packingInput.packingListDate)
              : existing.extraction.packingListDate,
          supplier:
            packingInput.supplier !== undefined
              ? normalizeOptional(packingInput.supplier)
              : existing.extraction.supplier,
          consignee:
            packingInput.consignee !== undefined
              ? normalizeOptional(packingInput.consignee)
              : existing.extraction.consignee,
          shipmentReference:
            packingInput.shipmentReference !== undefined
              ? normalizeOptional(packingInput.shipmentReference)
              : existing.extraction.shipmentReference,
          countryOfOrigin:
            packingInput.countryOfOrigin !== undefined
              ? normalizeOptional(packingInput.countryOfOrigin)
              : existing.extraction.countryOfOrigin,
          totalPackages:
            packingInput.totalPackages !== undefined
              ? packingInput.totalPackages
              : existing.extraction.totalPackages,
          totalGrossWeight:
            packingInput.totalGrossWeight !== undefined
              ? packingInput.totalGrossWeight
              : existing.extraction.totalGrossWeight,
          totalNetWeight:
            packingInput.totalNetWeight !== undefined
              ? packingInput.totalNetWeight
              : existing.extraction.totalNetWeight,
          weightUnit:
            packingInput.weightUnit !== undefined
              ? normalizeOptional(packingInput.weightUnit)
              : existing.extraction.weightUnit,
          lines: withPackingLines(packingInput.lines ?? currentLines).map(
            (line) => {
              const previous = currentLines.find(
                (item) => item.lineKey === line.lineKey,
              );
              return {
                ...line,
                sourceTariffCode:
                  line.sourceTariffCode ?? previous?.sourceTariffCode ?? null,
                documentHtsLookup:
                  line.documentHtsLookup ?? previous?.documentHtsLookup ?? null,
                documentHtsKind:
                  line.documentHtsKind ?? previous?.documentHtsKind ?? null,
                sourceHtsCodes: line.sourceHtsCodes ?? previous?.sourceHtsCodes,
              };
            },
          ),
        };

        await writeExtraction(id, {
          packingListNumber: packingList.packingListNumber,
          packingListDate: packingList.packingListDate,
          supplier: packingList.supplier,
          consignee: packingList.consignee,
          shipmentReference: packingList.shipmentReference,
          countryOfOrigin: packingList.countryOfOrigin,
          totalPackages: packingList.totalPackages,
          totalGrossWeight: packingList.totalGrossWeight,
          totalNetWeight: packingList.totalNetWeight,
          weightUnit: packingList.weightUnit,
          linesJson: JSON.stringify(packingList.lines),
          missingFieldsJson: JSON.stringify(
            packingRequiredMissing(packingList),
          ),
          warningsAcknowledged:
            packingInput.acknowledgeWarnings === undefined
              ? existing.extraction.warningsAcknowledged
              : Boolean(packingInput.acknowledgeWarnings),
          status: "in_review",
          updatedAt: now,
        });
      } else {
        const invoiceInput = input as UpdateExtractionDraftInput;
        const currentLines = JSON.parse(
          existing.extraction.linesJson,
        ) as ExtractedLine[];

        const invoice: ExtractedInvoice = {
          invoiceNumber:
            invoiceInput.invoiceNumber !== undefined
              ? normalizeOptional(invoiceInput.invoiceNumber)
              : existing.extraction.invoiceNumber,
          invoiceDate:
            invoiceInput.invoiceDate !== undefined
              ? normalizeOptional(invoiceInput.invoiceDate)
              : existing.extraction.invoiceDate,
          supplier:
            invoiceInput.supplier !== undefined
              ? normalizeOptional(invoiceInput.supplier)
              : existing.extraction.supplier,
          consignee:
            invoiceInput.consignee !== undefined
              ? normalizeOptional(invoiceInput.consignee)
              : existing.extraction.consignee,
          currency: normalizeInvoiceCurrency(
            invoiceInput.currency !== undefined
              ? invoiceInput.currency
              : existing.extraction.currency,
          ),
          countryOfOrigin:
            invoiceInput.countryOfOrigin !== undefined
              ? normalizeOptional(invoiceInput.countryOfOrigin)
              : existing.extraction.countryOfOrigin,
          invoiceTotal:
            invoiceInput.invoiceTotal !== undefined
              ? invoiceInput.invoiceTotal
              : existing.extraction.invoiceTotalMinor == null
                ? null
                : existing.extraction.invoiceTotalMinor / 100,
          lines: withRecalculatedLines(invoiceInput.lines ?? currentLines).map(
            (line) => {
              const previous = currentLines.find(
                (item) => item.lineKey === line.lineKey,
              );
              return {
                ...line,
                sourceTariffCode:
                  line.sourceTariffCode ?? previous?.sourceTariffCode ?? null,
                documentHtsLookup:
                  line.documentHtsLookup ?? previous?.documentHtsLookup ?? null,
                documentHtsKind:
                  line.documentHtsKind ?? previous?.documentHtsKind ?? null,
                sourceHtsCodes: line.sourceHtsCodes ?? previous?.sourceHtsCodes,
              };
            },
          ),
        };

        await writeExtraction(id, {
          invoiceNumber: invoice.invoiceNumber,
          invoiceDate: invoice.invoiceDate,
          supplier: invoice.supplier,
          consignee: invoice.consignee,
          currency: invoice.currency,
          countryOfOrigin: invoice.countryOfOrigin ?? null,
          invoiceTotalMinor:
            invoice.invoiceTotal == null
              ? null
              : toMinorUnits(invoice.invoiceTotal),
          linesJson: JSON.stringify(invoice.lines),
          missingFieldsJson: JSON.stringify(requiredMissing(invoice)),
          warningsAcknowledged:
            invoiceInput.acknowledgeWarnings === undefined
              ? existing.extraction.warningsAcknowledged
              : Boolean(invoiceInput.acknowledgeWarnings),
          status: "in_review",
          updatedAt: now,
        });
      }

      const updated = await findExtractionRow(id);
      if (!updated) {
        throw new HttpError(404, "Extraction not found");
      }

      return { data: mapRow(updated) };
    },

    async reject(id: string, input: RejectExtractionInput = {}) {
      const existing = await findExtractionRow(id);
      if (!existing) {
        throw new HttpError(404, "Extraction not found");
      }

      if (existing.extraction.status === "approved") {
        throw new HttpError(409, "Approved extractions cannot be rejected");
      }

      const now = new Date();
      await writeExtraction(id, {
        status: "rejected",
        rejectedReason: normalizeOptional(input.reason),
        rejectedAt: now,
        updatedAt: now,
      });

      const updated = await findExtractionRow(id);
      if (!updated) {
        throw new HttpError(404, "Extraction not found");
      }
      return { data: mapRow(updated) };
    },

    async importApproved(id: string, input: ImportExtractionInput = {}) {
      return withImportLock(id, () => this.importApprovedUnlocked(id, input));
    },

    async importApprovedUnlocked(id: string, input: ImportExtractionInput = {}) {
      const existing = await findExtractionRow(id);
      if (!existing) {
        throw new HttpError(404, "Extraction not found");
      }

      if (existing.extraction.status === "approved") {
        throw new HttpError(
          409,
          "This extraction was already approved and imported. Extract again to create a new review draft.",
        );
      }

      if (
        existing.extraction.status !== "ready_for_review" &&
        existing.extraction.status !== "in_review"
      ) {
        throw new HttpError(
          409,
          "Only reviews that are ready or in progress can be approved",
        );
      }

      if (isProductLineExtractionKind(existing.extraction.extractionKind)) {
        return this.approvePackingList(id, existing, input);
      }

      const shipment = isPostgresProvider()
        ? await findShipmentCurrencyPostgres(existing.extraction.shipmentId)
        : (
            await database
              .select({
                id: shipments.id,
                currency: shipments.currency,
                companyId: shipments.companyId,
              })
              .from(shipments)
              .where(eq(shipments.id, existing.extraction.shipmentId))
              .limit(1)
          )[0];
      if (!shipment) {
        throw new HttpError(404, "Shipment not found");
      }

      const lines = withRecalculatedLines(
        JSON.parse(existing.extraction.linesJson) as ExtractedLine[],
      );
      const selectedKeys = input.lineKeys ? new Set(input.lineKeys) : null;
      const linesToImport = lines.filter((line) => {
        if (selectedKeys) {
          return selectedKeys.has(line.lineKey);
        }
        return line.selected !== false;
      });

      if (linesToImport.length === 0) {
        throw new HttpError(400, "Select at least one product line to import");
      }

      const invoice: ExtractedInvoice = {
        invoiceNumber: existing.extraction.invoiceNumber,
        invoiceDate: existing.extraction.invoiceDate,
        supplier: existing.extraction.supplier,
        consignee: existing.extraction.consignee,
        currency: normalizeInvoiceCurrency(existing.extraction.currency),
        countryOfOrigin: existing.extraction.countryOfOrigin,
        invoiceTotal:
          existing.extraction.invoiceTotalMinor == null
            ? null
            : existing.extraction.invoiceTotalMinor / 100,
        lines: lines.map((line) => ({
          ...line,
          selected: linesToImport.some(
            (candidate) => candidate.lineKey === line.lineKey,
          ),
        })),
      };

      const validation = buildExtractionValidation({
        invoice,
        shipmentCurrency: shipment.currency,
        warningsAcknowledged:
          Boolean(existing.extraction.warningsAcknowledged) ||
          Boolean(input.acknowledgeWarnings),
        documentType:
          existing.extraction.confirmedDocumentType ??
          existing.extraction.detectedDocumentType ??
          existing.document?.documentType ??
          null,
      });

      if (hasBlockingValidationErrors(validation)) {
        throw new HttpError(400, "Blocking validation errors prevent approval", {
          issues: validation
            .filter(
              (issue) =>
                issue.severity === "error" || issue.severity === "missing",
            )
            .map((issue) => issue.message),
          validation,
        });
      }

      const hasWarnings = validation.some(
        (issue) => issue.severity === "warning",
      );
      if (
        hasWarnings &&
        !existing.extraction.warningsAcknowledged &&
        !input.acknowledgeWarnings
      ) {
        throw new HttpError(
          400,
          "Acknowledge invoice warnings before approving",
          { validation },
        );
      }

      const existingSourceProducts = await listSourceProductsForDocument(
        database,
        shipment.id,
        existing.extraction.documentId,
      );
      const existingByIdentity = new Map<string, ExistingSourceProduct>();
      for (const product of existingSourceProducts) {
        const key = sourceRowIdentity(product);
        if (key) existingByIdentity.set(key, product);
      }
      const importOperationId = createId();
      const reimportMode = input.reimportMode;

      const existingSkus = isPostgresProvider()
        ? await listSkusForShipmentPostgres(shipment.id)
        : (
            await database
              .select({ sku: products.sku })
              .from(products)
              .where(eq(products.shipmentId, shipment.id))
          ).map((row) => row.sku);
      const desiredSkus = linesToImport.map((line, index) =>
        invoiceLineImportSku(line, index),
      );
      const allocatedSkus = allocateUniqueSkus(desiredSkus, existingSkus);

      const invoiceNumber = normalizeOptional(existing.extraction.invoiceNumber);
      const importedProductIds: string[] = [];
      const now = new Date();
      const productRows: ProductInsertRow[] = [];
      const attributeRows: Array<{
        productId: string;
        attributesJson: string;
        updatedAt: Date;
      }> = [];

      for (let i = 0; i < linesToImport.length; i += 1) {
        const line = linesToImport[i]!;
        const originalSku = desiredSkus[i]!;
        const sku = allocatedSkus[i]!;
        const identity = sourceRowIdentity({
          sourceDocumentId: existing.extraction.documentId,
          sourceWorksheetIndex: line.sourceWorksheetIndex ?? null,
          sourceRowNumber: line.sourceRowNumber ?? null,
        });
        const prior = identity ? existingByIdentity.get(identity) : undefined;
        if (prior) {
          importedProductIds.push(prior.id);
          const wantsUpdate =
            reimportMode === "update_from_source" || reimportMode === "reprocess";
          if (wantsUpdate && !wasManuallyCorrected(prior)) {
            const descriptionForUpdate = productDescriptionFromExtractedLine(line);
            if (descriptionForUpdate && line.countryOfOrigin && line.quantity != null && line.unitPrice != null) {
              const nextSnapshot = productSnapshot({
                productName: importProductName(line),
                description: descriptionForUpdate,
                quantity: line.quantity,
                countryOfOrigin: line.countryOfOrigin.trim(),
                unitPrice: toMinorUnits(line.unitPrice),
              });
              await updateSourceProductFromImport(database, prior.id, {
                productName: importProductName(line),
                description: descriptionForUpdate,
                quantity: line.quantity,
                countryOfOrigin: line.countryOfOrigin.trim(),
                unitPrice: toMinorUnits(line.unitPrice),
                documentHtsCode:
                  prior.documentHtsCode &&
                  prior.sourceTariffCode &&
                  prior.documentHtsCode !== prior.sourceTariffCode
                    ? prior.documentHtsCode
                    : (line.documentHtsCode ?? line.sourceTariffCode ?? null),
                sourceTariffCode:
                  prior.sourceTariffCode ??
                  line.sourceTariffCode ??
                  line.documentHtsCode ??
                  null,
                documentHtsLookup: lookupHtsCode(
                  prior.documentHtsCode &&
                    prior.sourceTariffCode &&
                    prior.documentHtsCode !== prior.sourceTariffCode
                    ? prior.documentHtsCode
                    : (line.documentHtsCode ?? line.sourceTariffCode ?? null),
                ),
                importedSnapshotJson: nextSnapshot,
                updatedAt: new Date(),
              });
            }
          }
          continue;
        }
        if (
          existingSourceProducts.some((product) => product.sourceRowNumber == null) &&
          existingSourceProducts.length > 0
        ) {
          continue;
        }
        if (reimportMode === "view_existing") {
          continue;
        }
        const productId = createId();
        importedProductIds.push(productId);
        const baseNote = invoiceNumber
          ? `Imported from commercial invoice ${invoiceNumber}`
          : "Imported from commercial invoice extraction";
        const note =
          sku.toLowerCase() === originalSku.toLowerCase()
            ? baseNote
            : `${baseNote}. Original product code: ${originalSku}`;
        const description = productDescriptionFromExtractedLine(line);
        if (!description) {
          throw new HttpError(
            400,
            `Line ${line.lineKey} is missing a product description`,
            { field: "description", lineKey: line.lineKey },
          );
        }
        productRows.push({
          id: productId,
          shipmentId: shipment.id,
          sku,
          productName: importProductName(line),
          description,
          // Document HS is stored in classification attributes only — never
          // auto-applied as a confirmed product HTS code.
          htsCode: null,
          countryOfOrigin: line.countryOfOrigin!.trim(),
          quantity: line.quantity!,
          unitOfMeasure: (line.unitOfMeasure ?? "EA").trim(),
          unitPrice: toMinorUnits(line.unitPrice!),
          grossWeight: null,
          netWeight: null,
          notes: line.consolidationNote ? `${note}. ${line.consolidationNote}` : note,
          sourceDocumentId: existing.extraction.documentId,
          sourceExtractionId: existing.extraction.id,
          sourceLineKey: line.lineKey,
          sourceWorksheetName: line.sourceWorksheetName ?? null,
          sourceWorksheetIndex: line.sourceWorksheetIndex ?? null,
          sourceRowNumber: line.sourceRowNumber ?? null,
          sourceOriginalName: line.sourceProductName ?? line.productName ?? line.description,
          sourceOriginalDescription: line.sourceDescription ?? line.description,
          sourceOriginalQuantity: line.sourceQuantity ?? line.quantity,
          sourceExtendedValue: line.sourceExtendedValue ?? line.lineTotal,
          sourceCountryOfOrigin: line.sourceCountryOfOrigin ?? line.countryOfOrigin,
          sourceTariffCode: line.sourceTariffCode ?? line.documentHtsCode ?? null,
          documentHtsCode: line.documentHtsCode ?? line.sourceTariffCode ?? null,
          documentHtsLookup: lookupHtsCode(
            line.documentHtsCode ?? line.sourceTariffCode ?? null,
          ),
          importOperationId,
          unitPriceDerived: line.unitPriceDerived ? 1 : 0,
          skuGenerated: line.sku?.trim() ? 0 : 1,
          importedSnapshotJson: productSnapshot({
            productName: importProductName(line),
            description,
            quantity: line.quantity!,
            countryOfOrigin: line.countryOfOrigin!.trim(),
            unitPrice: toMinorUnits(line.unitPrice!),
          }),
          createdAt: now,
          updatedAt: now,
        });

        const attributes = classificationAttributesFromExtractedLine({
          ...line,
          documentHtsCode:
            line.documentHtsCode ??
            (looksLikeDocumentHtsCode(line.sku)
              ? line.sku!.replace(/\s/g, "")
              : null),
        });
        if (Object.keys(attributes).length > 0) {
          attributeRows.push({
            productId,
            attributesJson: JSON.stringify(attributes),
            updatedAt: now,
          });
        }
      }

      const importInvoiceProducts = async () => {
        await insertProductsInBatches(database, productRows, attributeRows);
        await writeExtraction(id, {
          status: "approved",
          currency: invoice.currency,
          warningsAcknowledged: true,
          importedProductIdsJson: JSON.stringify(importedProductIds),
          importedAt: now,
          updatedAt: now,
        });
      };

      if (isPostgresProvider()) {
        await importInvoiceProducts();
      } else {
        await runSqliteTransactionAsync(sqliteHandle, importInvoiceProducts);
      }

      await markComparisonsOutdatedForDocuments(database, [
        existing.extraction.documentId,
      ]);

      await prepareImportedProductClassification(importedProductIds, database);
      try {
        const { applyExtractedChapter98Codes } = await import(
          "../hts/returned-goods.service"
        );
        await applyExtractedChapter98Codes(
          shipment.id,
          existing.extraction.id,
          linesToImport,
          database,
        );
      } catch {
        // Regular invoice import must succeed if Chapter 98 persistence fails.
      }

      schedulePostImportBackground(importedProductIds, {
        screenProductsByIds: (ids) => compliance.screenProductsByIds(ids),
        scheduleResearch: (productId) =>
          webResearch.scheduleAutomaticResearchBackground(
            productId,
            "product_import",
          ),
        scheduleHtsValidation: (productId) =>
          assignedHtsValidation.scheduleValidationBackground(productId),
      });

      let invoiceCorrectedCount = 0;
      try {
        const originalInvoice = JSON.parse(
          existing.extraction.originalInvoiceJson,
        ) as { lines?: unknown };
        const originalLines = JSON.stringify(originalInvoice.lines ?? []);
        if (originalLines !== existing.extraction.linesJson) {
          invoiceCorrectedCount = 1;
        }
      } catch {
        invoiceCorrectedCount = 0;
      }
      void createContinuousLearningService({ database })
        .captureExtractionApproved({
          companyId: shipment.companyId,
          shipmentId: shipment.id,
          sourceDocumentId: existing.extraction.documentId,
          sourceExtractionId: id,
          lineCount: importedProductIds.length,
          correctedLineCount: invoiceCorrectedCount,
        })
        .catch(() => undefined);

      try {
        const resultPayload = existing.extraction.resultJson
          ? (JSON.parse(existing.extraction.resultJson) as {
              layoutSnapshot?: {
                headers: string[];
                fieldIndexes: Partial<Record<string, number>>;
              };
            })
          : null;
        const snapshot = resultPayload?.layoutSnapshot;
        if (snapshot?.headers?.length && snapshot.fieldIndexes) {
          await createLayoutFingerprintService({ database }).upsert({
            companyId: shipment.companyId,
            documentKind: documentKindFromExtraction(
              existing.extraction.extractionKind,
            ),
            headers: snapshot.headers,
            fieldIndexes: snapshot.fieldIndexes,
            trustCategory:
              invoiceCorrectedCount > 0 ? "correction" : "observation",
            sourceExtractionId: id,
          });
        }
      } catch {
        // Layout learning is best-effort.
      }

      const updated = await findExtractionRow(id);
      if (!updated) {
        throw new HttpError(500, "Extraction import did not persist");
      }

      const meta = await getShipmentProductTotals(
        database,
        shipment.id,
        shipment.currency,
      );

      return {
        data: {
          extraction: mapRow(updated),
          importedProductIds,
        },
        meta,
      };
    },

    async approvePackingList(
      id: string,
      existing: NonNullable<Awaited<ReturnType<typeof findExtractionRow>>>,
      input: ImportExtractionInput = {},
    ) {
      const packingList: ExtractedPackingList = {
        packingListNumber: existing.extraction.packingListNumber,
        packingListDate: existing.extraction.packingListDate,
        supplier: existing.extraction.supplier,
        consignee: existing.extraction.consignee,
        shipmentReference: existing.extraction.shipmentReference,
        countryOfOrigin: existing.extraction.countryOfOrigin,
        totalPackages: existing.extraction.totalPackages,
        totalGrossWeight: existing.extraction.totalGrossWeight,
        totalNetWeight: existing.extraction.totalNetWeight,
        weightUnit: existing.extraction.weightUnit,
        lines: withPackingLines(
          JSON.parse(existing.extraction.linesJson) as PackingLine[],
        ),
      };

      const validation = buildPackingListValidation({ packingList });
      if (hasBlockingValidationErrors(validation)) {
        throw new HttpError(
          400,
          "Blocking validation errors prevent packing list approval",
          {
            issues: validation
              .filter(
                (issue) =>
                  issue.severity === "error" || issue.severity === "missing",
              )
              .map((issue) => issue.message),
            validation,
          },
        );
      }

      const hasWarnings = validation.some(
        (issue) => issue.severity === "warning",
      );
      if (
        hasWarnings &&
        !existing.extraction.warningsAcknowledged &&
        !input.acknowledgeWarnings
      ) {
        throw new HttpError(
          400,
          "Acknowledge packing list warnings before approving",
          { validation },
        );
      }

      const shipment = isPostgresProvider()
        ? await findShipmentCurrencyPostgres(existing.extraction.shipmentId)
        : (
            await database
              .select({
                id: shipments.id,
                currency: shipments.currency,
                companyId: shipments.companyId,
              })
              .from(shipments)
              .where(eq(shipments.id, existing.extraction.shipmentId))
              .limit(1)
          )[0];
      if (!shipment) {
        throw new HttpError(404, "Shipment not found");
      }

      const existingSourceProducts = await listSourceProductsForDocument(
        database,
        shipment.id,
        existing.extraction.documentId,
      );
      const existingByIdentity = new Map<string, ExistingSourceProduct>();
      for (const product of existingSourceProducts) {
        const key = sourceRowIdentity(product);
        if (key) existingByIdentity.set(key, product);
      }
      const importOperationId = createId();
      const reimportMode = input.reimportMode;

      const selectedKeys = input.lineKeys ? new Set(input.lineKeys) : null;
      const linesToImport = packingList.lines.filter((line) => {
        if (selectedKeys) {
          return selectedKeys.has(line.lineKey);
        }
        return line.selected !== false;
      });
      if (linesToImport.length === 0) {
        throw new HttpError(
          400,
          "Select at least one packing list line to import as products",
        );
      }

      for (const line of linesToImport) {
        const origin =
          line.countryOfOrigin?.trim() ||
          packingList.countryOfOrigin?.trim() ||
          null;
        if (!origin) {
          throw new HttpError(
            400,
            `Line ${line.lineKey} is missing country of origin. Set it on the line or packing list header before approving.`,
            { field: "countryOfOrigin", lineKey: line.lineKey },
          );
        }
        if (!line.description?.trim() && !line.sku?.trim()) {
          throw new HttpError(
            400,
            `Line ${line.lineKey} needs a SKU or description to import as a product`,
            { field: "description", lineKey: line.lineKey },
          );
        }
      }

      const desiredSkus = linesToImport.map((line, index) =>
        packingLineImportSku(line, index),
      );
      const existingSkus = isPostgresProvider()
        ? await listSkusForShipmentPostgres(shipment.id)
        : (
            await database
              .select({ sku: products.sku })
              .from(products)
              .where(eq(products.shipmentId, shipment.id))
          ).map((row) => row.sku);
      const allocatedSkus = allocateUniqueSkus(desiredSkus, existingSkus);

      const packingListNumber = normalizeOptional(packingList.packingListNumber);
      const importedProductIds: string[] = [];
      const now = new Date();
      const productRows: ProductInsertRow[] = [];
      const attributeRows: Array<{
        productId: string;
        attributesJson: string;
        updatedAt: Date;
      }> = [];

      for (let i = 0; i < linesToImport.length; i += 1) {
        const line = linesToImport[i]!;
        const originalSku = desiredSkus[i]!;
        const sku = allocatedSkus[i]!;
        const identity = sourceRowIdentity({
          sourceDocumentId: existing.extraction.documentId,
          sourceWorksheetIndex: line.sourceWorksheetIndex ?? null,
          sourceRowNumber: line.sourceRowNumber ?? null,
        });
        const prior = identity ? existingByIdentity.get(identity) : undefined;
        if (prior) {
          importedProductIds.push(prior.id);
          const wantsUpdate =
            reimportMode === "update_from_source" || reimportMode === "reprocess";
          if (wantsUpdate && !wasManuallyCorrected(prior)) {
            const descriptionForUpdate =
              productDescriptionFromExtractedLine(line) || line.sku?.trim() || originalSku;
            const countryForUpdate = (
              line.countryOfOrigin?.trim() ||
              packingList.countryOfOrigin?.trim() ||
              prior.countryOfOrigin
            ).trim();
            const nextSnapshot = productSnapshot({
              productName: importProductName(line),
              description: descriptionForUpdate,
              quantity: line.quantity ?? prior.quantity,
              countryOfOrigin: countryForUpdate,
              unitPrice: prior.unitPrice,
            });
            await updateSourceProductFromImport(database, prior.id, {
              productName: importProductName(line),
              description: descriptionForUpdate,
              quantity: line.quantity ?? prior.quantity,
              countryOfOrigin: countryForUpdate,
              unitPrice: prior.unitPrice,
              documentHtsCode:
                prior.documentHtsCode &&
                prior.sourceTariffCode &&
                prior.documentHtsCode !== prior.sourceTariffCode
                  ? prior.documentHtsCode
                  : (line.documentHtsCode ?? line.sourceTariffCode ?? null),
              sourceTariffCode:
                prior.sourceTariffCode ??
                line.sourceTariffCode ??
                line.documentHtsCode ??
                null,
              documentHtsLookup: lookupHtsCode(
                prior.documentHtsCode &&
                  prior.sourceTariffCode &&
                  prior.documentHtsCode !== prior.sourceTariffCode
                  ? prior.documentHtsCode
                  : (line.documentHtsCode ?? line.sourceTariffCode ?? null),
              ),
              importedSnapshotJson: nextSnapshot,
              updatedAt: new Date(),
            });
          }
          continue;
        }
        if (
          existingSourceProducts.some((product) => product.sourceRowNumber == null) &&
          existingSourceProducts.length > 0
        ) {
          continue;
        }
        if (reimportMode === "view_existing") {
          continue;
        }
        const productId = createId();
        importedProductIds.push(productId);
        const description =
          productDescriptionFromExtractedLine(line) ||
          line.sku?.trim() ||
          originalSku;
        const countryOfOrigin = (
          line.countryOfOrigin?.trim() ||
          packingList.countryOfOrigin?.trim() ||
          ""
        ).trim();
        const isCustoms =
          existing.extraction.extractionKind === "customs_product_list";
        // Customs schedules carry Ext.Bid as lineTotal (not unit price). Derive
        // unit price for product rows when qty + extended value are present.
        let unitPriceMajor =
          line.unitPrice != null && Number.isFinite(line.unitPrice)
            ? line.unitPrice
            : null;
        let derivedUnitFromExtBid = false;
        if (
          unitPriceMajor == null &&
          line.lineTotal != null &&
          Number.isFinite(line.lineTotal) &&
          line.quantity != null &&
          line.quantity > 0
        ) {
          unitPriceMajor =
            Math.round((line.lineTotal / line.quantity) * 100) / 100;
          derivedUnitFromExtBid = true;
        }
        if (unitPriceMajor == null || !Number.isFinite(unitPriceMajor)) {
          unitPriceMajor = 0;
        }
        const baseNote = isCustoms
          ? packingListNumber
            ? `Imported from customs product list ${packingListNumber}`
            : "Imported from customs product list extraction"
          : packingListNumber
            ? `Imported from packing list ${packingListNumber}`
            : "Imported from packing list extraction";
        const priceNote =
          line.unitPrice == null
            ? derivedUnitFromExtBid && line.lineTotal != null
              ? ` Ext.Bid/extended value ${line.lineTotal} imported; unit price derived as quantity ÷ extended value.`
              : isCustoms
                ? " Extended line value was preserved separately; unit price was not on the document and was set to 0 for product import."
                : " Unit price was not on the packing list and was set to 0 for product import."
            : "";
        const uomMissing = !line.unitOfMeasure?.trim();
        const uomNote =
          uomMissing && isCustoms
            ? " Unit of measure was not on the customs product list; stored as EA for product persistence only."
            : "";
        const skuNote =
          sku.toLowerCase() === originalSku.toLowerCase()
            ? ""
            : ` Original code: ${originalSku}.`;
        const sectionNote = line.sectionLabel?.trim()
          ? ` Section: ${line.sectionLabel.trim()}.`
          : "";
        const docHtsNote = line.documentHtsCode?.trim()
          ? ` Document HTS ${line.documentHtsCode.trim()} preserved for comparison (not auto-applied).`
          : "";
        const extBidNote =
          isCustoms && line.lineTotal != null && Number.isFinite(line.lineTotal)
            ? ` Document Ext.Bid/extended value: ${line.lineTotal}.`
            : "";
        productRows.push({
          id: productId,
          shipmentId: shipment.id,
          sku,
          productName: importProductName(line),
          description,
          // Never overwrite with document HTS — leave null for ClearEntry recommendations.
          htsCode: null,
          countryOfOrigin,
          quantity: line.quantity!,
          unitOfMeasure: (line.unitOfMeasure?.trim() || "EA").trim(),
          unitPrice: toMinorUnits(unitPriceMajor),
          grossWeight: line.grossWeight ?? null,
          netWeight: line.netWeight ?? null,
          notes:
            `${baseNote}.${priceNote}${extBidNote}${uomNote}${sectionNote}${docHtsNote}${skuNote}${
              line.consolidationNote ? ` ${line.consolidationNote}` : ""
            }`.trim(),
          sourceDocumentId: existing.extraction.documentId,
          sourceExtractionId: existing.extraction.id,
          sourceLineKey: line.lineKey,
          sourceWorksheetName: line.sourceWorksheetName ?? null,
          sourceWorksheetIndex: line.sourceWorksheetIndex ?? null,
          sourceRowNumber: line.sourceRowNumber ?? null,
          sourceOriginalName: line.sourceProductName ?? line.description,
          sourceOriginalDescription: line.sourceDescription ?? line.description,
          sourceOriginalQuantity: line.sourceQuantity ?? line.quantity,
          sourceExtendedValue: line.sourceExtendedValue ?? line.lineTotal,
          sourceCountryOfOrigin: line.sourceCountryOfOrigin ?? countryOfOrigin,
          sourceTariffCode: line.sourceTariffCode ?? line.documentHtsCode ?? null,
          documentHtsCode: line.documentHtsCode ?? line.sourceTariffCode ?? null,
          documentHtsLookup: lookupHtsCode(
            line.documentHtsCode ?? line.sourceTariffCode ?? null,
          ),
          importOperationId,
          unitPriceDerived: line.unitPriceDerived || derivedUnitFromExtBid ? 1 : 0,
          skuGenerated: line.sku?.trim() ? 0 : 1,
          importedSnapshotJson: productSnapshot({
            productName: importProductName(line),
            description,
            quantity: line.quantity!,
            countryOfOrigin,
            unitPrice: toMinorUnits(unitPriceMajor),
          }),
          createdAt: now,
          updatedAt: now,
        });

        const attributes = classificationAttributesFromExtractedLine({
          ...line,
          documentHtsCode:
            line.documentHtsCode ??
            (looksLikeDocumentHtsCode(line.sku)
              ? line.sku!.replace(/\s/g, "")
              : null),
        });
        if (Object.keys(attributes).length > 0) {
          attributeRows.push({
            productId,
            attributesJson: JSON.stringify(attributes),
            updatedAt: now,
          });
        }
      }

      const importPackingProducts = async () => {
        await insertProductsInBatches(database, productRows, attributeRows);
        await writeExtraction(id, {
          status: "approved",
          warningsAcknowledged: true,
          importedProductIdsJson: JSON.stringify(importedProductIds),
          importedAt: now,
          updatedAt: now,
        });
      };

      if (isPostgresProvider()) {
        await importPackingProducts();
      } else {
        await runSqliteTransactionAsync(sqliteHandle, importPackingProducts);
      }

      await markComparisonsOutdatedForDocuments(database, [
        existing.extraction.documentId,
      ]);

      await prepareImportedProductClassification(importedProductIds, database);
      try {
        const { applyExtractedChapter98Codes } = await import(
          "../hts/returned-goods.service"
        );
        await applyExtractedChapter98Codes(
          existing.extraction.shipmentId,
          existing.extraction.id,
          linesToImport,
          database,
        );
      } catch {
        // Regular packing-list import must succeed if Chapter 98 persistence fails.
      }

      schedulePostImportBackground(importedProductIds, {
        screenProductsByIds: (ids) => compliance.screenProductsByIds(ids),
        scheduleResearch: (productId) =>
          webResearch.scheduleAutomaticResearchBackground(
            productId,
            "product_import",
          ),
        scheduleHtsValidation: (productId) =>
          assignedHtsValidation.scheduleValidationBackground(productId),
      });

      let packingCorrectedCount = 0;
      try {
        const originalPacking = existing.extraction.originalPackingJson
          ? (JSON.parse(existing.extraction.originalPackingJson) as {
              lines?: unknown;
            })
          : null;
        const originalLines = JSON.stringify(originalPacking?.lines ?? []);
        if (originalLines !== existing.extraction.linesJson) {
          packingCorrectedCount = 1;
        }
      } catch {
        packingCorrectedCount = 0;
      }
      void createContinuousLearningService({ database })
        .captureExtractionApproved({
          companyId: shipment.companyId,
          shipmentId: shipment.id,
          sourceDocumentId: existing.extraction.documentId,
          sourceExtractionId: id,
          lineCount: importedProductIds.length,
          correctedLineCount: packingCorrectedCount,
        })
        .catch(() => undefined);

      const updated = await findExtractionRow(id);
      if (!updated) {
        throw new HttpError(500, "Packing list approval did not persist");
      }

      const meta = await getShipmentProductTotals(
        database,
        shipment.id,
        shipment.currency,
      );

      return {
        data: {
          extraction: mapRow(updated),
          importedProductIds,
        },
        meta,
      };
    },
  };
}

function looksLikeDocumentHtsCode(value: string | null | undefined) {
  if (!value?.trim()) return false;
  return /^\d{4}(\.\d{2}){0,3}$/.test(value.replace(/\s/g, ""));
}

function skuFromDescriptionOrName(
  line: {
    description?: string | null;
    productName?: string | null;
  },
  index: number,
  prefix: string,
) {
  const source = line.productName?.trim() || line.description?.trim() || "";
  if (source) {
    const cleaned = source
      .slice(0, 48)
      .replace(/\s+/g, "_")
      .replace(/[^\w.\-#]/g, "");
    if (cleaned) return cleaned;
  }
  return `${prefix}-${index + 1}`;
}

function packingLineImportSku(line: PackingLine, index: number) {
  const rawSku = line.sku?.trim() || null;
  // Document HTS/HS must not become the product SKU (Products table confusion).
  if (rawSku && !looksLikeDocumentHtsCode(rawSku)) {
    return rawSku;
  }
  return skuFromDescriptionOrName(line, index, "PL-LINE");
}

function invoiceLineImportSku(
  line: {
    sku?: string | null;
    description?: string | null;
    productName?: string | null;
  },
  index: number,
) {
  const rawSku = line.sku?.trim() || null;
  if (rawSku && !looksLikeDocumentHtsCode(rawSku)) {
    return rawSku;
  }
  return skuFromDescriptionOrName(line, index, "INV-LINE");
}

function importProductName(
  line: {
    productName?: string | null;
    description?: string | null;
  },
) {
  return (
    productNameFromExtractedLine(line) ||
    (line.description?.trim() ? line.description.trim().slice(0, 200) : null)
  );
}

export const extractionsService = createExtractionsService();

export function createExtractionsServiceWithRoots(options: {
  database: Database;
  documentsRoot: string;
}) {
  return createExtractionsService({
    database: options.database,
    storage: createDocumentStorage(options.documentsRoot),
  });
}
