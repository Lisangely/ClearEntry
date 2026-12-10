import {
  HTS_CLASSIFICATION_DISCLAIMER,
  createHtsReviewSchema,
  htsSearchQuerySchema,
  importHtsReferenceSchema,
  normalizeHtsCode,
  updateHtsReviewSchema,
  type CreateHtsReviewInput,
  type HtsClassificationReview,
  type HtsEdition,
  type HtsImportSummary,
  type HtsProductReviewPayload,
  type HtsReferenceCode,
  type HtsSearchQuery,
  type HtsShipmentSummary,
  type ImportHtsReferenceInput,
  type UpdateHtsReviewInput,
} from "@clearentry/shared";
import { and, desc, eq, like, or, sql } from "drizzle-orm";
import type { DatabaseSync } from "node:sqlite";
import { env } from "../../config";
import {
  type Database,
  db as defaultDb,
  sqlite as defaultSqlite,
} from "../../database/client";
import { createId } from "../../database/ids";
import {
  documents,
  htsClassificationReviews,
  htsCodes,
  htsEditions,
  products,
  shipments,
} from "../../database/schema";
import { isPostgresProvider, requireEpochMs } from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import { runSqliteTransactionAsync } from "../../lib/sqlite-transaction";
import {
  assertOfficialSourceUrl,
  detectHtsDatasetFormat,
  parseOfficialHtsDataset,
  sha256Hex,
} from "./hts-dataset";
import { importUsitcHtsCsvInBatches } from "./hts-csv";
import type { ParsedHtsEntry } from "./hts-parse-types";
import {
  deleteHtsEditionPostgres,
  findExactHtsCodePostgres,
  findHtsEditionByChecksumPostgres,
  findMoreSpecificHtsCodesPostgres,
  getActiveOrLatestHtsEditionPostgres,
  getHtsEditionPostgres,
  insertHtsCodesBatchPostgres,
  insertHtsEditionPostgres,
  listHtsEditionsPostgres,
  searchHtsCodesPostgres,
  setActiveHtsEditionPostgres,
  updateHtsEditionPostgres,
} from "./hts.postgres";
import {
  getClassificationReviewByIdPostgres,
  getLatestClassificationReviewByProductIdPostgres,
  insertHtsClassificationReviewPostgres,
  listClassificationReviewsByProductIdPostgres,
  listProductsForShipmentPostgres,
  loadProductByIdPostgres,
  loadProductWithShipmentAndSourceDocPostgres,
  mapReviewPg,
  requireShipmentExistsPostgres,
  updateHtsClassificationReviewPostgres,
  updateProductHtsCodePostgres,
} from "./hts-reviews.postgres";
import { validateHtsCodeAgainstReference } from "./hts-validation";
import { createHtsAutoApprovalService } from "./hts-auto-approval.service";

/** Free 512Mi: keep insert batches small and yield so healthchecks stay green. */
const HTS_INSERT_BATCH_SIZE = 40;
/** Soft ceiling — full USITC revision CSV is ~4MB; larger uploads risk OOM. */
const HTS_MAX_IMPORT_BYTES = 8 * 1024 * 1024;

function yieldEventLoop() {
  return new Promise<void>((resolve) => setImmediate(resolve));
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

function mapEdition(row: typeof htsEditions.$inferSelect): HtsEdition {
  return {
    id: row.id,
    editionLabel: row.editionLabel,
    revisionNumber: row.revisionNumber ?? null,
    publicationDate: row.publicationDate ?? null,
    source: row.source,
    sourceUrl: row.sourceUrl,
    sourceFilename: row.sourceFilename ?? null,
    fileFormat: (row.fileFormat as HtsEdition["fileFormat"]) ?? null,
    fileChecksum: row.fileChecksum ?? null,
    importStatus: row.importStatus as HtsEdition["importStatus"],
    isActive: Boolean(row.isActive),
    rejectedCount: row.rejectedCount ?? 0,
    warningCount: row.warningCount ?? 0,
    importWarnings: parseWarningsJson(row.importWarningsJson),
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
    importedAt: toIso(row.importedAt) ?? new Date(0).toISOString(),
    codeCount: row.codeCount,
  };
}

function mapReferenceCode(
  row: typeof htsCodes.$inferSelect,
  edition: typeof htsEditions.$inferSelect,
): HtsReferenceCode {
  return {
    id: row.id,
    editionId: row.editionId,
    htsCode: row.htsCode,
    normalizedCode: row.normalizedCode,
    parentCode: row.parentCode ?? null,
    statisticalSuffix: row.statisticalSuffix ?? null,
    description: row.description,
    indent: row.indent,
    classificationLevel:
      row.classificationLevel as HtsReferenceCode["classificationLevel"],
    unitOfQuantity: row.unitOfQuantity,
    generalRate: row.generalRate,
    specialRate: row.specialRate,
    column2Rate: row.column2Rate,
    quotaQuantity: row.quotaQuantity,
    additionalDuties: row.additionalDuties,
    editionLabel: edition.editionLabel,
    source: edition.source,
    publicationDate: edition.publicationDate ?? null,
    effectiveFrom: edition.effectiveFrom,
    effectiveTo: edition.effectiveTo,
  };
}

function mapReview(
  row: typeof htsClassificationReviews.$inferSelect,
): HtsClassificationReview {
  return {
    id: row.id,
    productId: row.productId,
    shipmentId: row.shipmentId,
    originalHtsCode: row.originalHtsCode,
    selectedHtsCode: row.selectedHtsCode,
    validationStatus:
      row.validationStatus as HtsClassificationReview["validationStatus"],
    reviewStatus: row.reviewStatus as HtsClassificationReview["reviewStatus"],
    reviewNotes: row.reviewNotes,
    flaggedForAdditionalReview: Boolean(row.flaggedForAdditionalReview),
    referenceEditionId: row.referenceEditionId,
    referenceEditionLabel: row.referenceEditionLabel,
    confirmedAt: toIso(row.confirmedAt),
    reviewerIdentifier: row.reviewerIdentifier,
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
  };
}

function buildImportSummary(input: {
  edition: HtsEdition;
  importedCount: number;
  alreadyImported: boolean;
  activated: boolean;
  fileChecksum: string;
}): HtsImportSummary {
  return {
    editionName: input.edition.editionLabel,
    publicationDate: input.edition.publicationDate,
    source: input.edition.source,
    sourceUrl: input.edition.sourceUrl,
    sourceFilename: input.edition.sourceFilename,
    fileFormat: input.edition.fileFormat,
    fileChecksum: input.fileChecksum,
    totalEntriesImported: input.importedCount,
    rejectedRecords: input.edition.rejectedCount,
    importWarnings: input.edition.importWarnings,
    importStatus: input.edition.importStatus,
    alreadyImported: input.alreadyImported,
    activated: input.activated,
  };
}

export function createHtsService(options?: {
  database?: Database;
  sqlite?: DatabaseSync;
}) {
  const database = options?.database ?? defaultDb;
  const sqliteHandle = options?.sqlite ?? defaultSqlite;

  async function activeOrLatestEdition() {
    if (isPostgresProvider()) {
      return getActiveOrLatestHtsEditionPostgres();
    }
    const active = await database
      .select()
      .from(htsEditions)
      .where(eq(htsEditions.isActive, true))
      .orderBy(desc(htsEditions.importedAt))
      .limit(1);
    if (active[0]) return mapEdition(active[0]);

    const rows = await database
      .select()
      .from(htsEditions)
      .orderBy(desc(htsEditions.importedAt))
      .limit(1);
    return rows[0] ? mapEdition(rows[0]) : null;
  }

  async function validateCode(input: {
    htsCode: string | null | undefined;
    productDescription?: string | null;
    editionId?: string | null;
  }) {
    let edition: HtsEdition | null = null;
    if (input.editionId) {
      if (isPostgresProvider()) {
        edition = await getHtsEditionPostgres(input.editionId);
      } else {
        const rows = await database
          .select()
          .from(htsEditions)
          .where(eq(htsEditions.id, input.editionId))
          .limit(1);
        edition = rows[0] ? mapEdition(rows[0]) : null;
      }
    } else {
      edition = await activeOrLatestEdition();
    }

    if (!edition) {
      return validateHtsCodeAgainstReference({
        htsCode: input.htsCode,
        productDescription: input.productDescription,
        referenceDataAvailable: false,
        exactMatch: null,
      });
    }

    const normalized = normalizeHtsCode(input.htsCode ?? null);
    if (!normalized) {
      return validateHtsCodeAgainstReference({
        htsCode: input.htsCode,
        productDescription: input.productDescription,
        referenceDataAvailable: true,
        exactMatch: null,
      });
    }

    if (isPostgresProvider()) {
      const exact = await findExactHtsCodePostgres(edition.id, normalized);
      const moreSpecific = exact
        ? []
        : await findMoreSpecificHtsCodesPostgres(edition.id, normalized);
      return validateHtsCodeAgainstReference({
        htsCode: input.htsCode,
        productDescription: input.productDescription,
        referenceDataAvailable: true,
        exactMatch: exact,
        moreSpecificMatches: moreSpecific,
      });
    }

    const exactRows = await database
      .select({
        code: htsCodes,
        edition: htsEditions,
      })
      .from(htsCodes)
      .innerJoin(htsEditions, eq(htsEditions.id, htsCodes.editionId))
      .where(
        and(
          eq(htsCodes.editionId, edition.id),
          eq(htsCodes.normalizedCode, normalized),
        ),
      )
      .limit(1);
    const exact = exactRows[0] ?? null;
    const moreSpecific = exact
      ? []
      : await database
          .select({
            code: htsCodes,
            edition: htsEditions,
          })
          .from(htsCodes)
          .innerJoin(htsEditions, eq(htsEditions.id, htsCodes.editionId))
          .where(
            and(
              eq(htsCodes.editionId, edition.id),
              like(htsCodes.normalizedCode, `${normalized}%`),
              sql`length(${htsCodes.normalizedCode}) > ${normalized.length}`,
            ),
          )
          .orderBy(htsCodes.normalizedCode)
          .limit(5);

    return validateHtsCodeAgainstReference({
      htsCode: input.htsCode,
      productDescription: input.productDescription,
      referenceDataAvailable: true,
      exactMatch: exact
        ? mapReferenceCode(exact.code, exact.edition)
        : null,
      moreSpecificMatches: moreSpecific.map((row) =>
        mapReferenceCode(row.code, row.edition),
      ),
    });
  }

  async function setActiveEdition(editionId: string) {
    if (isPostgresProvider()) {
      await setActiveHtsEditionPostgres(editionId);
      return;
    }
    const now = new Date();
    await database
      .update(htsEditions)
      .set({ isActive: false, updatedAt: now })
      .where(eq(htsEditions.isActive, true));
    await database
      .update(htsEditions)
      .set({ isActive: true, updatedAt: now })
      .where(eq(htsEditions.id, editionId));
  }

  return {
    async listEditions() {
      if (isPostgresProvider()) {
        return { data: await listHtsEditionsPostgres() };
      }
      const rows = await database
        .select()
        .from(htsEditions)
        .orderBy(desc(htsEditions.importedAt));
      return { data: rows.map(mapEdition) };
    },

    async activateEdition(editionId: string) {
      if (isPostgresProvider()) {
        const edition = await getHtsEditionPostgres(editionId);
        if (!edition) {
          throw new HttpError(404, "HTS edition not found");
        }
        if (edition.importStatus === "failed") {
          throw new HttpError(400, "Cannot activate a failed HTS import");
        }
        await setActiveEdition(editionId);
        await createHtsAutoApprovalService({ database }).recheckAfterEditionChange();
        const updated = await getHtsEditionPostgres(editionId);
        return { data: updated! };
      }
      const rows = await database
        .select()
        .from(htsEditions)
        .where(eq(htsEditions.id, editionId))
        .limit(1);
      const edition = rows[0];
      if (!edition) {
        throw new HttpError(404, "HTS edition not found");
      }
      if (edition.importStatus === "failed") {
        throw new HttpError(400, "Cannot activate a failed HTS import");
      }
      await setActiveEdition(editionId);
      await createHtsAutoApprovalService({ database }).recheckAfterEditionChange();
      const updated = await database
        .select()
        .from(htsEditions)
        .where(eq(htsEditions.id, editionId))
        .limit(1);
      return { data: mapEdition(updated[0]!) };
    },

    async importReference(
      input: ImportHtsReferenceInput,
      file: Buffer,
      filename?: string | null,
    ) {
      const parsedInput = importHtsReferenceSchema.parse(input);
      if (parsedInput.importToken !== env.htsImportToken) {
        throw new HttpError(
          403,
          "HTS import requires the local import token. Set HTS_IMPORT_TOKEN or use the documented local workflow.",
        );
      }

      if (file.byteLength > HTS_MAX_IMPORT_BYTES) {
        throw new HttpError(
          413,
          `HTS file is too large for Free-tier import (${Math.round(file.byteLength / (1024 * 1024))}MB). Use a USITC CSV/JSON under ${Math.round(HTS_MAX_IMPORT_BYTES / (1024 * 1024))}MB, or import on a larger instance.`,
        );
      }

      try {
        assertOfficialSourceUrl(parsedInput.sourceUrl);
      } catch (error) {
        throw new HttpError(
          400,
          error instanceof Error ? error.message : "Invalid source URL",
        );
      }

      const checksum = sha256Hex(file);
      const usePostgres = isPostgresProvider();
      let existingEdition: HtsEdition | null = null;
      if (usePostgres) {
        existingEdition = await findHtsEditionByChecksumPostgres(checksum);
      } else {
        const existingByChecksum = await database
          .select()
          .from(htsEditions)
          .where(eq(htsEditions.fileChecksum, checksum))
          .orderBy(desc(htsEditions.importedAt))
          .limit(1);
        existingEdition = existingByChecksum[0]
          ? mapEdition(existingByChecksum[0])
          : null;
      }

      if (
        existingEdition &&
        (existingEdition.importStatus === "completed" ||
          existingEdition.importStatus === "partial")
      ) {
        const edition = { ...existingEdition };
        if (parsedInput.activateOnImport && !edition.isActive) {
          await setActiveEdition(edition.id);
          edition.isActive = true;
        }
        return {
          data: {
            edition,
            importedCount: edition.codeCount,
            summary: buildImportSummary({
              edition,
              importedCount: edition.codeCount,
              alreadyImported: true,
              activated: edition.isActive,
              fileChecksum: checksum,
            }),
          },
        };
      }

      // Drop failed/pending attempts with the same checksum so retries can proceed.
      if (
        existingEdition &&
        (existingEdition.importStatus === "failed" ||
          existingEdition.importStatus === "pending")
      ) {
        if (usePostgres) {
          await deleteHtsEditionPostgres(existingEdition.id);
        } else {
          await database
            .delete(htsEditions)
            .where(eq(htsEditions.id, existingEdition.id));
        }
      }

      const sourceFilename =
        parsedInput.sourceFilename?.trim() || filename?.trim() || null;
      const format = detectHtsDatasetFormat(file, sourceFilename);
      const editionId = createId();
      const now = new Date();

      const insertCodeBatch = async (batch: ParsedHtsEntry[]) => {
        if (batch.length === 0) return;
        if (usePostgres) {
          await insertHtsCodesBatchPostgres(editionId, batch, now.getTime());
        } else {
          await runSqliteTransactionAsync(sqliteHandle, async () => {
            for (const row of batch) {
              await database.insert(htsCodes).values({
                id: createId(),
                editionId,
                htsCode: row.htsCode,
                normalizedCode: row.normalizedCode,
                parentCode: row.parentCode,
                statisticalSuffix: row.statisticalSuffix,
                description: row.description,
                indent: row.indent,
                classificationLevel: row.classificationLevel,
                unitOfQuantity: row.unitOfQuantity,
                generalRate: row.generalRate,
                specialRate: row.specialRate,
                column2Rate: row.column2Rate,
                quotaQuantity: row.quotaQuantity,
                additionalDuties: row.additionalDuties,
                sourceMetadata: row.sourceMetadata,
                createdAt: now,
              });
            }
          });
        }
        await yieldEventLoop();
      };

      const markFailed = async (message: string) => {
        try {
          if (usePostgres) {
            await updateHtsEditionPostgres(editionId, {
              importStatus: "failed",
              importWarningsJson: JSON.stringify([message]),
            });
          } else {
            await database
              .update(htsEditions)
              .set({
                importStatus: "failed",
                importWarningsJson: JSON.stringify([message]),
                updatedAt: new Date(),
              })
              .where(eq(htsEditions.id, editionId));
          }
        } catch {
          // Best-effort: edition row may not exist yet.
        }
      };

      let importedCount = 0;
      let rejectedCount = 0;
      let warningMessages: string[] = [];
      let rejectedSamples: Array<{
        rowNumber: number;
        reason: string;
        rawCode?: string | null;
      }> = [];

      try {
        // Create pending edition shell before heavy inserts.
        if (usePostgres) {
          await insertHtsEditionPostgres({
            id: editionId,
            editionLabel: parsedInput.editionLabel,
            revisionNumber: parsedInput.revisionNumber ?? null,
            publicationDate: parsedInput.publicationDate ?? null,
            source: parsedInput.source,
            sourceUrl: parsedInput.sourceUrl ?? null,
            sourceFilename,
            fileFormat: format,
            fileChecksum: checksum,
            importStatus: "pending",
            isActive: false,
            rejectedCount: 0,
            warningCount: 0,
            importWarningsJson: "[]",
            effectiveFrom: parsedInput.effectiveFrom ?? null,
            effectiveTo: parsedInput.effectiveTo ?? null,
            codeCount: 0,
            importedAt: now.getTime(),
          });
        } else {
          await database.insert(htsEditions).values({
            id: editionId,
            editionLabel: parsedInput.editionLabel,
            revisionNumber: parsedInput.revisionNumber ?? null,
            publicationDate: parsedInput.publicationDate ?? null,
            source: parsedInput.source,
            sourceUrl: parsedInput.sourceUrl ?? null,
            sourceFilename,
            fileFormat: format,
            fileChecksum: checksum,
            importStatus: "pending",
            isActive: false,
            rejectedCount: 0,
            warningCount: 0,
            importWarningsJson: "[]",
            effectiveFrom: parsedInput.effectiveFrom ?? null,
            effectiveTo: parsedInput.effectiveTo ?? null,
            importedAt: now,
            codeCount: 0,
            createdAt: now,
            updatedAt: now,
          });
        }

        if (format === "csv") {
          const { walkUsitcHtsCsv } = await import("./hts-csv");
          let summary;
          try {
            summary = walkUsitcHtsCsv(
              file,
              () => {
                /* summary only */
              },
              { buildEntries: false },
            );
          } catch (error) {
            await markFailed(
              error instanceof Error ? error.message : "Unable to parse HTS CSV",
            );
            throw new HttpError(
              400,
              error instanceof Error
                ? error.message
                : "Unable to parse HTS dataset",
            );
          }

          rejectedCount = summary.rejected.length;
          warningMessages = [
            ...summary.warnings,
            ...summary.rejected.map(
              (item) =>
                `Rejected row ${item.rowNumber}: ${item.reason}${item.rawCode ? ` (${item.rawCode})` : ""}`,
            ),
          ];
          rejectedSamples = summary.rejected.slice(0, 25);

          if (summary.importableCount === 0) {
            await markFailed(
              "HTS dataset did not contain any importable codes",
            );
            throw new HttpError(
              400,
              "HTS dataset did not contain any importable codes",
            );
          }

          if (rejectedCount > 0 && !parsedInput.confirmPartialImport) {
            if (usePostgres) {
              await deleteHtsEditionPostgres(editionId);
            } else {
              await database
                .delete(htsEditions)
                .where(eq(htsEditions.id, editionId));
            }
            throw new HttpError(
              409,
              `HTS dataset parsed with ${rejectedCount} rejected record(s). Re-submit with confirmPartialImport=true to store a partial edition, or fix the source file.`,
              {
                rejected: rejectedSamples,
                warnings: summary.warnings.slice(0, 25),
                importableCount: summary.importableCount,
              },
            );
          }

          const imported = await importUsitcHtsCsvInBatches(file, {
            batchSize: HTS_INSERT_BATCH_SIZE,
            flush: insertCodeBatch,
            // Summary already validated above; skip the duplicate pass.
            skipSummary: true,
            knownSummary: summary,
          });
          importedCount = imported.importedCount;
        } else {
          let parsed;
          try {
            parsed = parseOfficialHtsDataset(file, sourceFilename);
          } catch (error) {
            await markFailed(
              error instanceof Error
                ? error.message
                : "Unable to parse HTS dataset",
            );
            throw new HttpError(
              400,
              error instanceof Error
                ? error.message
                : "Unable to parse HTS dataset",
            );
          }

          if (parsed.rows.length === 0) {
            await markFailed("HTS dataset did not contain any importable codes");
            throw new HttpError(
              400,
              "HTS dataset did not contain any importable codes",
            );
          }

          rejectedCount = parsed.rejected.length;
          warningMessages = [
            ...parsed.warnings,
            ...parsed.rejected.map(
              (item) =>
                `Rejected row ${item.rowNumber}: ${item.reason}${item.rawCode ? ` (${item.rawCode})` : ""}`,
            ),
          ];
          rejectedSamples = parsed.rejected.slice(0, 25);

          if (rejectedCount > 0 && !parsedInput.confirmPartialImport) {
            if (usePostgres) {
              await deleteHtsEditionPostgres(editionId);
            } else {
              await database
                .delete(htsEditions)
                .where(eq(htsEditions.id, editionId));
            }
            throw new HttpError(
              409,
              `HTS dataset parsed with ${rejectedCount} rejected record(s). Re-submit with confirmPartialImport=true to store a partial edition, or fix the source file.`,
              {
                rejected: rejectedSamples,
                warnings: parsed.warnings.slice(0, 25),
                importableCount: parsed.rows.length,
              },
            );
          }

          for (let i = 0; i < parsed.rows.length; i += HTS_INSERT_BATCH_SIZE) {
            const slice = parsed.rows.slice(i, i + HTS_INSERT_BATCH_SIZE);
            await insertCodeBatch(slice);
            importedCount += slice.length;
          }
          parsed.rows.length = 0;
        }
      } catch (error) {
        if (error instanceof HttpError) throw error;
        await markFailed(
          error instanceof Error ? error.message : "HTS import failed",
        );
        throw new HttpError(
          500,
          error instanceof Error
            ? `HTS import failed: ${error.message}`
            : "HTS import failed",
        );
      }

      if (importedCount === 0) {
        await markFailed("HTS dataset did not contain any importable codes");
        throw new HttpError(
          400,
          "HTS dataset did not contain any importable codes",
        );
      }

      const importStatus = rejectedCount > 0 ? "partial" : "completed";
      const warningsJson = JSON.stringify(warningMessages.slice(0, 200));

      if (usePostgres) {
        await updateHtsEditionPostgres(editionId, {
          importStatus,
          isActive: Boolean(parsedInput.activateOnImport),
          rejectedCount,
          warningCount: warningMessages.length,
          importWarningsJson: warningsJson,
          codeCount: importedCount,
          clearActiveOthers: Boolean(parsedInput.activateOnImport),
        });
      } else {
        if (parsedInput.activateOnImport) {
          await database
            .update(htsEditions)
            .set({ isActive: false, updatedAt: new Date() })
            .where(eq(htsEditions.isActive, true));
        }

        await database
          .update(htsEditions)
          .set({
            importStatus,
            isActive: Boolean(parsedInput.activateOnImport),
            rejectedCount,
            warningCount: warningMessages.length,
            importWarningsJson: warningsJson,
            codeCount: importedCount,
            updatedAt: new Date(),
          })
          .where(eq(htsEditions.id, editionId));
      }

      const edition = usePostgres
        ? (await getHtsEditionPostgres(editionId))!
        : mapEdition(
            (
              await database
                .select()
                .from(htsEditions)
                .where(eq(htsEditions.id, editionId))
                .limit(1)
            )[0]!,
          );

      // SQLite FTS rebuild can OOM Free after a full revision import.
      // Postgres path only records tsvector metadata (trigger already maintains search_vector).
      setImmediate(() => {
        void (async () => {
          try {
            const { createHybridSemanticSearchService } = await import(
              "./hybrid-semantic-search.service"
            );
            await createHybridSemanticSearchService({
              database,
            }).rebuildEditionIndex(editionId);
          } catch {
            // Non-blocking: search still works via LIKE / tsvector fallbacks.
          }
          try {
            const { createVerifiedClassificationsService } = await import(
              "./verified-classifications.service"
            );
            await createVerifiedClassificationsService({
              database,
            }).markEditionReviewRequired(editionId);
          } catch {
            // Non-blocking: library may be empty
          }
        })();
      });

      return {
        data: {
          edition,
          importedCount,
          summary: buildImportSummary({
            edition,
            importedCount,
            alreadyImported: false,
            activated: edition.isActive,
            fileChecksum: checksum,
          }),
          semanticIndex: null,
        },
      };
    },

    async search(query: HtsSearchQuery) {
      const parsed = htsSearchQuerySchema.parse(query);
      let edition: HtsEdition | null = null;
      if (parsed.editionId) {
        if (isPostgresProvider()) {
          edition = await getHtsEditionPostgres(parsed.editionId);
        } else {
          const editionRows = await database
            .select()
            .from(htsEditions)
            .where(eq(htsEditions.id, parsed.editionId))
            .limit(1);
          edition = editionRows[0] ? mapEdition(editionRows[0]) : null;
        }
      } else {
        edition = await activeOrLatestEdition();
      }

      if (!edition) {
        return {
          data: [] as HtsReferenceCode[],
          meta: {
            edition: null,
            referenceDataAvailable: false,
          },
        };
      }

      if (isPostgresProvider()) {
        const data = await searchHtsCodesPostgres({
          editionId: edition.id,
          q: parsed.q,
          code: parsed.code,
          description: parsed.description,
          heading: parsed.heading,
          subheading: parsed.subheading,
          limit: parsed.limit,
        });
        return {
          data,
          meta: {
            edition,
            referenceDataAvailable: true,
          },
        };
      }

      const filters = [eq(htsCodes.editionId, edition.id)];
      const q = parsed.q?.trim();
      const code = parsed.code?.trim();
      const description = parsed.description?.trim();
      const heading = parsed.heading?.trim();
      const subheading = parsed.subheading?.trim();

      if (code) {
        const normalized = normalizeHtsCode(code) ?? code;
        filters.push(like(htsCodes.normalizedCode, `${normalized}%`));
      }
      if (heading) {
        const normalized = normalizeHtsCode(heading) ?? heading;
        filters.push(like(htsCodes.normalizedCode, `${normalized}%`));
      }
      if (subheading) {
        const normalized = normalizeHtsCode(subheading) ?? subheading;
        filters.push(like(htsCodes.normalizedCode, `${normalized}%`));
      }
      if (description) {
        filters.push(like(htsCodes.description, `%${description}%`));
      }
      if (q) {
        const normalized = normalizeHtsCode(q);
        filters.push(
          or(
            like(htsCodes.description, `%${q}%`),
            like(htsCodes.htsCode, `%${q}%`),
            normalized
              ? like(htsCodes.normalizedCode, `${normalized}%`)
              : sql`1=0`,
          )!,
        );
      }

      const rows = await database
        .select({
          code: htsCodes,
          edition: htsEditions,
        })
        .from(htsCodes)
        .innerJoin(htsEditions, eq(htsEditions.id, htsCodes.editionId))
        .where(and(...filters))
        .orderBy(htsCodes.normalizedCode)
        .limit(parsed.limit);

      return {
        data: rows.map((row) => mapReferenceCode(row.code, row.edition)),
        meta: {
          edition,
          referenceDataAvailable: true,
        },
      };
    },

    async getByCode(code: string, editionId?: string) {
      const validation = await validateCode({
        htsCode: code,
        editionId,
      });
      return {
        data: validation.reference,
        meta: { validation },
      };
    },

    async getProductReview(productId: string): Promise<{
      data: HtsProductReviewPayload;
    }> {
      if (isPostgresProvider()) {
        const product =
          await loadProductWithShipmentAndSourceDocPostgres(productId);
        const validation = await validateCode({
          htsCode: product.htsCode,
          productDescription: product.description,
        });
        const reviewRows =
          await listClassificationReviewsByProductIdPostgres(productId);
        return {
          data: {
            product,
            validation,
            latestReview: reviewRows[0] ? mapReviewPg(reviewRows[0]) : null,
            reviewHistory: reviewRows.map(mapReviewPg),
            disclaimer: HTS_CLASSIFICATION_DISCLAIMER,
          },
        };
      }

      const productRows = await database
        .select({
          product: products,
          shipmentCurrency: shipments.currency,
          sourceFilename: documents.originalFilename,
        })
        .from(products)
        .innerJoin(shipments, eq(shipments.id, products.shipmentId))
        .leftJoin(documents, eq(documents.id, products.sourceDocumentId))
        .where(eq(products.id, productId))
        .limit(1);
      const row = productRows[0];
      if (!row) {
        throw new HttpError(404, "Product not found");
      }

      const validation = await validateCode({
        htsCode: row.product.htsCode,
        productDescription: row.product.description,
      });

      const reviews = await database
        .select()
        .from(htsClassificationReviews)
        .where(eq(htsClassificationReviews.productId, productId))
        .orderBy(desc(htsClassificationReviews.createdAt));

      return {
        data: {
          product: {
            id: row.product.id,
            shipmentId: row.product.shipmentId,
            sku: row.product.sku,
            description: row.product.description,
            countryOfOrigin: row.product.countryOfOrigin,
            htsCode: row.product.htsCode,
            quantity: Number(row.product.quantity),
            unitOfMeasure: row.product.unitOfMeasure,
            unitPrice: Number(row.product.unitPrice),
            currency: row.shipmentCurrency,
            sourceDocumentId: row.product.sourceDocumentId,
            sourceDocumentFilename: row.sourceFilename ?? null,
          },
          validation,
          latestReview: reviews[0] ? mapReview(reviews[0]) : null,
          reviewHistory: reviews.map(mapReview),
          disclaimer: HTS_CLASSIFICATION_DISCLAIMER,
        },
      };
    },

    async createProductReview(productId: string, input: CreateHtsReviewInput) {
      const parsed = createHtsReviewSchema.parse(input);
      if (isPostgresProvider()) {
        const product = await loadProductByIdPostgres(productId);
        const selectedCode =
          parsed.selectedHtsCode !== undefined
            ? parsed.selectedHtsCode
            : product.htsCode;
        const validation = await validateCode({
          htsCode: selectedCode,
          productDescription: product.description,
        });
        const edition = await activeOrLatestEdition();
        const now = new Date();
        const reviewStatus =
          parsed.flagForAdditionalReview || parsed.reviewStatus === "flagged"
            ? "flagged"
            : (parsed.reviewStatus ?? "draft");
        const id = createId();
        await insertHtsClassificationReviewPostgres({
          id,
          productId: product.id,
          shipmentId: product.shipmentId,
          originalHtsCode: product.htsCode,
          selectedHtsCode: selectedCode,
          validationStatus: validation.status,
          reviewStatus,
          reviewNotes: parsed.reviewNotes ?? null,
          flaggedForAdditionalReview: Boolean(
            parsed.flagForAdditionalReview || reviewStatus === "flagged",
          ),
          referenceEditionId: edition?.id ?? null,
          referenceEditionLabel: edition?.editionLabel ?? null,
          confirmedAt: reviewStatus === "confirmed" ? now : null,
          reviewerIdentifier: null,
          createdAt: now,
          updatedAt: now,
        });
        if (reviewStatus === "confirmed" && selectedCode) {
          await updateProductHtsCodePostgres(product.id, selectedCode, now);
          await createHtsAutoApprovalService({ database }).markManualApproval(
            product.id,
          );
        }
        const created = await getClassificationReviewByIdPostgres(id);
        return { data: mapReviewPg(created) };
      }

      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .limit(1);
      const product = productRows[0];
      if (!product) {
        throw new HttpError(404, "Product not found");
      }

      const selectedCode =
        parsed.selectedHtsCode !== undefined
          ? parsed.selectedHtsCode
          : product.htsCode;
      const validation = await validateCode({
        htsCode: selectedCode,
        productDescription: product.description,
      });
      const edition = await activeOrLatestEdition();
      const now = new Date();
      const reviewStatus =
        parsed.flagForAdditionalReview || parsed.reviewStatus === "flagged"
          ? "flagged"
          : (parsed.reviewStatus ?? "draft");

      const id = createId();
      await database.insert(htsClassificationReviews).values({
        id,
        productId: product.id,
        shipmentId: product.shipmentId,
        originalHtsCode: product.htsCode,
        selectedHtsCode: selectedCode,
        validationStatus: validation.status,
        reviewStatus,
        reviewNotes: parsed.reviewNotes ?? null,
        flaggedForAdditionalReview: Boolean(
          parsed.flagForAdditionalReview || reviewStatus === "flagged",
        ),
        referenceEditionId: edition?.id ?? null,
        referenceEditionLabel: edition?.editionLabel ?? null,
        confirmedAt: reviewStatus === "confirmed" ? now : null,
        reviewerIdentifier: null,
        createdAt: now,
        updatedAt: now,
      });

      if (reviewStatus === "confirmed" && selectedCode) {
        await database
          .update(products)
          .set({
            htsCode: selectedCode,
            updatedAt: now,
          })
          .where(eq(products.id, product.id));
        await createHtsAutoApprovalService({ database }).markManualApproval(
          product.id,
        );
      }

      const created = await database
        .select()
        .from(htsClassificationReviews)
        .where(eq(htsClassificationReviews.id, id))
        .limit(1);
      return { data: mapReview(created[0]!) };
    },

    async updateReview(reviewId: string, input: UpdateHtsReviewInput) {
      const parsed = updateHtsReviewSchema.parse(input);
      if (isPostgresProvider()) {
        const existing = await getClassificationReviewByIdPostgres(reviewId);
        const product = await loadProductByIdPostgres(existing.product_id);
        const selectedCode =
          parsed.selectedHtsCode !== undefined
            ? parsed.selectedHtsCode
            : existing.selected_hts_code;
        const validation = await validateCode({
          htsCode: selectedCode,
          productDescription: product.description,
        });
        const edition = await activeOrLatestEdition();
        const now = new Date();
        const reviewStatus =
          parsed.flagForAdditionalReview || parsed.reviewStatus === "flagged"
            ? "flagged"
            : (parsed.reviewStatus ?? existing.review_status);
        const flaggedForAdditionalReview =
          parsed.flagForAdditionalReview !== undefined
            ? Boolean(parsed.flagForAdditionalReview)
            : reviewStatus === "flagged" ||
              Number(existing.flagged_for_additional_review) === 1;
        const existingConfirmedAt =
          existing.confirmed_at != null
            ? new Date(requireEpochMs(existing.confirmed_at))
            : null;
        await updateHtsClassificationReviewPostgres({
          reviewId,
          selectedHtsCode: selectedCode,
          validationStatus: validation.status,
          reviewStatus,
          reviewNotes:
            parsed.reviewNotes !== undefined
              ? parsed.reviewNotes
              : existing.review_notes,
          flaggedForAdditionalReview,
          referenceEditionId:
            edition?.id ?? existing.reference_edition_id,
          referenceEditionLabel:
            edition?.editionLabel ?? existing.reference_edition_label,
          confirmedAt:
            reviewStatus === "confirmed" ? (existingConfirmedAt ?? now) : null,
          updatedAt: now,
        });
        if (
          (reviewStatus === "confirmed" || parsed.applySelectedCodeToProduct) &&
          selectedCode
        ) {
          await updateProductHtsCodePostgres(product.id, selectedCode, now);
        }
        const updated = await getClassificationReviewByIdPostgres(reviewId);
        return { data: mapReviewPg(updated) };
      }

      const existingRows = await database
        .select()
        .from(htsClassificationReviews)
        .where(eq(htsClassificationReviews.id, reviewId))
        .limit(1);
      const existing = existingRows[0];
      if (!existing) {
        throw new HttpError(404, "HTS review not found");
      }

      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.id, existing.productId))
        .limit(1);
      const product = productRows[0];
      if (!product) {
        throw new HttpError(404, "Product not found");
      }

      const selectedCode =
        parsed.selectedHtsCode !== undefined
          ? parsed.selectedHtsCode
          : existing.selectedHtsCode;
      const validation = await validateCode({
        htsCode: selectedCode,
        productDescription: product.description,
      });
      const edition = await activeOrLatestEdition();
      const now = new Date();
      const reviewStatus =
        parsed.flagForAdditionalReview || parsed.reviewStatus === "flagged"
          ? "flagged"
          : (parsed.reviewStatus ?? existing.reviewStatus);

      await database
        .update(htsClassificationReviews)
        .set({
          selectedHtsCode: selectedCode,
          validationStatus: validation.status,
          reviewStatus,
          reviewNotes:
            parsed.reviewNotes !== undefined
              ? parsed.reviewNotes
              : existing.reviewNotes,
          flaggedForAdditionalReview:
            parsed.flagForAdditionalReview !== undefined
              ? Boolean(parsed.flagForAdditionalReview)
              : reviewStatus === "flagged" ||
                Boolean(existing.flaggedForAdditionalReview),
          referenceEditionId: edition?.id ?? existing.referenceEditionId,
          referenceEditionLabel:
            edition?.editionLabel ?? existing.referenceEditionLabel,
          confirmedAt:
            reviewStatus === "confirmed"
              ? (existing.confirmedAt ?? now)
              : null,
          updatedAt: now,
        })
        .where(eq(htsClassificationReviews.id, reviewId));

      if (
        (reviewStatus === "confirmed" || parsed.applySelectedCodeToProduct) &&
        selectedCode
      ) {
        await database
          .update(products)
          .set({
            htsCode: selectedCode,
            updatedAt: now,
          })
          .where(eq(products.id, product.id));
      }

      const updated = await database
        .select()
        .from(htsClassificationReviews)
        .where(eq(htsClassificationReviews.id, reviewId))
        .limit(1);
      return { data: mapReview(updated[0]!) };
    },

    async getShipmentSummary(shipmentId: string): Promise<{
      data: HtsShipmentSummary;
    }> {
      if (isPostgresProvider()) {
        await requireShipmentExistsPostgres(shipmentId);
        const edition = await activeOrLatestEdition();
        const productRows =
          await listProductsForShipmentPostgres(shipmentId);

        const summaryProducts = [];
        let withHtsCodes = 0;
        let missingHtsCodes = 0;
        let invalidReferenceCodes = 0;
        let needsReview = 0;
        let confirmedClassifications = 0;

        for (const product of productRows) {
          const validation = await validateCode({
            htsCode: product.htsCode,
            productDescription: product.description,
          });
          const latestReviewRow =
            await getLatestClassificationReviewByProductIdPostgres(product.id);
          const latestReview = latestReviewRow
            ? mapReviewPg(latestReviewRow)
            : null;

          if (product.htsCode?.trim()) withHtsCodes += 1;
          if (validation.status === "missing_hts_code") missingHtsCodes += 1;
          if (
            validation.status === "invalid_format" ||
            validation.status === "code_not_found"
          ) {
            invalidReferenceCodes += 1;
          }
          if (
            validation.status === "needs_classification_review" ||
            validation.status === "reference_data_unavailable" ||
            latestReview?.reviewStatus === "flagged" ||
            latestReview?.flaggedForAdditionalReview
          ) {
            needsReview += 1;
          }
          if (latestReview?.reviewStatus === "confirmed") {
            confirmedClassifications += 1;
          }

          summaryProducts.push({
            productId: product.id,
            sku: product.sku,
            description: product.description,
            htsCode: product.htsCode,
            officialDescription: validation.reference?.description ?? null,
            validationStatus: validation.status,
            reviewStatus: latestReview?.reviewStatus ?? null,
            flaggedForAdditionalReview: Boolean(
              latestReview?.flaggedForAdditionalReview,
            ),
            latestReviewId: latestReview?.id ?? null,
          });
        }

        return {
          data: {
            totalProducts: productRows.length,
            withHtsCodes,
            missingHtsCodes,
            invalidReferenceCodes,
            needsReview,
            confirmedClassifications,
            referenceEdition: edition,
            referenceDataAvailable: Boolean(edition),
            products: summaryProducts,
          },
        };
      }

      const shipmentRows = await database
        .select({ id: shipments.id })
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .limit(1);
      if (!shipmentRows[0]) {
        throw new HttpError(404, "Shipment not found");
      }

      const edition = await activeOrLatestEdition();
      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.shipmentId, shipmentId))
        .orderBy(products.sku);

      const summaryProducts = [];
      let withHtsCodes = 0;
      let missingHtsCodes = 0;
      let invalidReferenceCodes = 0;
      let needsReview = 0;
      let confirmedClassifications = 0;

      for (const product of productRows) {
        const validation = await validateCode({
          htsCode: product.htsCode,
          productDescription: product.description,
        });
        const latestReviewRows = await database
          .select()
          .from(htsClassificationReviews)
          .where(eq(htsClassificationReviews.productId, product.id))
          .orderBy(desc(htsClassificationReviews.createdAt))
          .limit(1);
        const latestReview = latestReviewRows[0]
          ? mapReview(latestReviewRows[0])
          : null;

        if (product.htsCode?.trim()) withHtsCodes += 1;
        if (validation.status === "missing_hts_code") missingHtsCodes += 1;
        if (
          validation.status === "invalid_format" ||
          validation.status === "code_not_found"
        ) {
          invalidReferenceCodes += 1;
        }
        if (
          validation.status === "needs_classification_review" ||
          validation.status === "reference_data_unavailable" ||
          latestReview?.reviewStatus === "flagged" ||
          latestReview?.flaggedForAdditionalReview
        ) {
          needsReview += 1;
        }
        if (latestReview?.reviewStatus === "confirmed") {
          confirmedClassifications += 1;
        }

        summaryProducts.push({
          productId: product.id,
          sku: product.sku,
          description: product.description,
          htsCode: product.htsCode,
          officialDescription: validation.reference?.description ?? null,
          validationStatus: validation.status,
          reviewStatus: latestReview?.reviewStatus ?? null,
          flaggedForAdditionalReview: Boolean(
            latestReview?.flaggedForAdditionalReview,
          ),
          latestReviewId: latestReview?.id ?? null,
        });
      }

      return {
        data: {
          totalProducts: productRows.length,
          withHtsCodes,
          missingHtsCodes,
          invalidReferenceCodes,
          needsReview,
          confirmedClassifications,
          referenceEdition: edition,
          referenceDataAvailable: Boolean(edition),
          products: summaryProducts,
        },
      };
    },
  };
}

export const htsService = createHtsService();
