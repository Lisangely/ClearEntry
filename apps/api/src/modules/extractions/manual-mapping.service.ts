import { eq } from "drizzle-orm";
import {
  INVOICE_ASSIGNABLE_FIELDS,
  PACKING_ASSIGNABLE_FIELDS,
  TRANSPORT_ASSIGNABLE_FIELDS,
  LINE_ASSIGNABLE_CELLS,
  assignManualMappingSchema,
  isProductLineExtractionKind,
  regionOcrRequestSchema,
  recalculateLineMajor,
  type AssignManualMappingInput,
  type ManualSourceMapping,
} from "@clearentry/shared";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  isPostgresProvider,
  requireEpochMs,
} from "../../database/postgres/pool";
import { documentExtractions } from "../../database/schema/document-extractions";
import { documentOcrPages } from "../../database/schema/document-ocr-pages";
import { documents } from "../../database/schema/documents";
import { HttpError } from "../../lib/http-error";
import { parseOrThrow } from "../../lib/parse";
import { env } from "../../config";
import { createDocumentsService } from "../documents/documents.service";
import { createTesseractOcr } from "./ocr/tesseract-ocr";
import { mapExtraction } from "./extractions.mapper";
import { findDocumentByIdPostgres } from "./extraction-jobs.postgres";
import {
  findExtractionRowPostgres,
  updateExtractionPostgres,
} from "./extractions.postgres";

function parseJsonArray<T>(raw: string | null | undefined, fallback: T[]): T[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

function parseJsonObject<T extends Record<string, unknown>>(
  raw: string | null | undefined,
  fallback: T,
): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as T)
      : fallback;
  } catch {
    return fallback;
  }
}

function allowedFieldsForKind(kind: string): readonly string[] {
  if (isProductLineExtractionKind(kind)) return PACKING_ASSIGNABLE_FIELDS;
  if (
    kind === "bill_of_lading" ||
    kind === "air_waybill" ||
    kind === "transport_document"
  ) {
    return TRANSPORT_ASSIGNABLE_FIELDS;
  }
  return INVOICE_ASSIGNABLE_FIELDS;
}

function validateFieldAssignment(
  kind: string,
  fieldPath: string,
  lineItemId: string | undefined,
) {
  if (fieldPath.startsWith("lines.")) {
    const parts = fieldPath.split(".");
    const cell = parts[2];
    if (parts.length !== 3 || !lineItemId || parts[1] !== lineItemId) {
      throw new HttpError(
        400,
        "Product line assignments require fieldPath lines.<lineKey>.<cell> with matching lineItemId",
      );
    }
    if (!(LINE_ASSIGNABLE_CELLS as readonly string[]).includes(cell ?? "")) {
      throw new HttpError(400, `Unsupported product cell: ${cell}`);
    }
    return;
  }
  if (!allowedFieldsForKind(kind).includes(fieldPath)) {
    throw new HttpError(
      400,
      `Unsupported field for this document type: ${fieldPath}`,
    );
  }
}

function coerceCorrectedValue(
  fieldPath: string,
  selectedText: string,
  correctedValue: AssignManualMappingInput["correctedValue"],
): string | number | null {
  const raw =
    correctedValue === undefined || correctedValue === null
      ? selectedText
      : correctedValue;
  if (raw == null) return null;
  const text = String(raw).trim();
  const cell = fieldPath.includes(".")
    ? fieldPath.split(".").pop()!
    : fieldPath;

  if (
    [
      "quantity",
      "unitPrice",
      "lineTotal",
      "invoiceTotal",
      "totalPackages",
      "totalGrossWeight",
      "totalNetWeight",
      "grossWeight",
      "netWeight",
      "packages",
    ].includes(cell)
  ) {
    const normalized = text.replace(/[^\d,.\-]/g, "").replace(/,/g, "");
    const number = Number(normalized);
    if (!Number.isFinite(number)) {
      throw new HttpError(400, `Value for ${cell} must be numeric`);
    }
    return number;
  }

  if (cell === "currency") {
    const code = text.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
    if (code.length !== 3) {
      throw new HttpError(400, "Currency must be a 3-letter code");
    }
    return code;
  }

  if (
    cell === "invoiceDate" ||
    cell === "documentDate" ||
    cell === "packingListDate"
  ) {
    if (
      !/\b\d{1,4}[\/\-. ](?:\d{1,2}|[A-Za-z]{3})[\/\-. ]\d{1,4}\b/.test(text) &&
      !/^\d{4}-\d{2}-\d{2}$/.test(text)
    ) {
      throw new HttpError(400, "Date value looks invalid");
    }
  }

  return text;
}

export function createManualMappingService(database: Database = defaultDb) {
  const documentsService = createDocumentsService({ database });

  async function loadExtractionRow(extractionId: string) {
    if (isPostgresProvider()) {
      const row = await findExtractionRowPostgres(extractionId);
      if (!row) throw new HttpError(404, "Extraction not found");
      return row;
    }
    const rows = await database
      .select({
        extraction: documentExtractions,
        document: {
          originalFilename: documents.originalFilename,
          mimeType: documents.mimeType,
          documentType: documents.documentType,
        },
      })
      .from(documentExtractions)
      .innerJoin(documents, eq(documents.id, documentExtractions.documentId))
      .where(eq(documentExtractions.id, extractionId))
      .limit(1);
    const row = rows[0];
    if (!row) throw new HttpError(404, "Extraction not found");
    return row;
  }

  return {
    async listOcrSegments(documentId: string, extractionId?: string) {
      if (isPostgresProvider()) {
        const document = await findDocumentByIdPostgres(documentId);
        if (!document) throw new HttpError(404, "Document not found");
        const pool = getAppPostgresPool();
        const result = await pool.query<{
          id: string;
          document_id: string;
          extraction_id: string | null;
          page_number: number | string;
          segments_json: string;
          page_width: number | string | null;
          page_height: number | string | null;
          processed_at: number | string;
        }>(
          `SELECT id, document_id, extraction_id, page_number, segments_json,
                  page_width, page_height, processed_at
           FROM document_ocr_pages
           WHERE document_id = $1`,
          [documentId],
        );
        const pages = result.rows.map((row) => ({
          id: row.id,
          documentId: row.document_id,
          extractionId: row.extraction_id,
          pageNumber: Number(row.page_number),
          segmentsJson: row.segments_json,
          pageWidth: row.page_width == null ? null : Number(row.page_width),
          pageHeight: row.page_height == null ? null : Number(row.page_height),
          processedAt: new Date(requireEpochMs(row.processed_at)),
        }));
        const filtered =
          extractionId != null
            ? pages.filter(
                (page) =>
                  page.extractionId == null ||
                  page.extractionId === extractionId,
              )
            : pages;
        const segments = filtered.flatMap((page) => {
          const parsed = parseJsonArray<{
            text?: string;
            bbox?: {
              x: number;
              y: number;
              width: number;
              height: number;
            } | null;
            confidence?: number | null;
            readingOrder?: number;
          }>(page.segmentsJson, []);
          return parsed
            .filter((segment) => Boolean(segment.text?.trim()))
            .map((segment, index) => ({
              id: `${page.id}:${segment.readingOrder ?? index}`,
              text: String(segment.text ?? "").trim(),
              pageNumber: page.pageNumber,
              boundingBox: segment.bbox ?? null,
              confidence:
                typeof segment.confidence === "number"
                  ? segment.confidence
                  : null,
              readingOrder: segment.readingOrder ?? index,
            }));
        });
        return { data: segments };
      }

      const documentRows = await database
        .select()
        .from(documents)
        .where(eq(documents.id, documentId))
        .limit(1);
      if (!documentRows[0]) throw new HttpError(404, "Document not found");

      const pages = await database
        .select()
        .from(documentOcrPages)
        .where(eq(documentOcrPages.documentId, documentId));

      const filtered =
        extractionId != null
          ? pages.filter(
              (page) =>
                page.extractionId == null || page.extractionId === extractionId,
            )
          : pages;

      const segments = filtered.flatMap((page) => {
        const parsed = parseJsonArray<{
          text?: string;
          bbox?: {
            x: number;
            y: number;
            width: number;
            height: number;
          } | null;
          confidence?: number | null;
          readingOrder?: number;
        }>(page.segmentsJson, []);
        return parsed
          .filter((segment) => Boolean(segment.text?.trim()))
          .map((segment, index) => ({
            id: `${page.id}:${segment.readingOrder ?? index}`,
            text: String(segment.text ?? "").trim(),
            pageNumber: page.pageNumber,
            boundingBox: segment.bbox ?? null,
            confidence:
              typeof segment.confidence === "number"
                ? segment.confidence
                : null,
            readingOrder: segment.readingOrder ?? index,
          }));
      });

      return { data: segments };
    },

    async assignMapping(extractionId: string, rawInput: unknown) {
      const input = parseOrThrow(assignManualMappingSchema.safeParse(rawInput));
      const row = await loadExtractionRow(extractionId);
      const extraction = row.extraction;

      if (extraction.status === "approved") {
        throw new HttpError(
          409,
          "Approved extractions cannot be edited in place. Create a new review revision first.",
        );
      }

      validateFieldAssignment(
        extraction.extractionKind,
        input.fieldPath,
        input.lineItemId,
      );

      const correctedValue = coerceCorrectedValue(
        input.fieldPath,
        input.selectedText,
        input.correctedValue,
      );

      const now = new Date();
      const mappings = parseJsonArray<ManualSourceMapping>(
        extraction.manualMappingsJson,
        [],
      );

      const mapped = mapExtraction(extraction, row.document);
      let originalValue: unknown = null;
      if (input.fieldPath.startsWith("lines.") && input.lineItemId) {
        const cell = input.fieldPath.split(".")[2]!;
        const linePool =
          isProductLineExtractionKind(mapped.extractionKind)
            ? (mapped.packingList?.lines ?? [])
            : mapped.invoice.lines;
        const line = linePool.find(
          (item) => item.lineKey === input.lineItemId,
        );
        originalValue = line
          ? ((line as unknown as Record<string, unknown>)[cell] ?? null)
          : null;
      } else if (mapped.extractionKind === "commercial_invoice") {
        originalValue =
          (mapped.invoice as unknown as Record<string, unknown>)[
            input.fieldPath
          ] ?? null;
      } else if (
        isProductLineExtractionKind(mapped.extractionKind) &&
        mapped.packingList
      ) {
        originalValue =
          (mapped.packingList as unknown as Record<string, unknown>)[
            input.fieldPath
          ] ?? null;
      } else if (mapped.transport) {
        originalValue =
          (mapped.transport as unknown as Record<string, unknown>)[
            input.fieldPath
          ] ?? null;
      }

      const mapping: ManualSourceMapping = {
        id: createId(),
        documentId: extraction.documentId,
        extractionId,
        fieldPath: input.fieldPath,
        lineItemId: input.lineItemId,
        originalValue,
        selectedText: input.selectedText,
        correctedValue,
        sourcePage: input.sourcePage,
        boundingBoxes: input.boundingBoxes,
        method: input.method,
        createdAt: now.toISOString(),
        revertedAt: null,
      };

      const updates: Record<string, unknown> = {
        updatedAt: now,
        status:
          extraction.status === "ready_for_review" ||
          extraction.status === "in_review"
            ? "in_review"
            : extraction.status,
        manualMappingsJson: JSON.stringify([...mappings, mapping]),
      };

      const sourceLocation = {
        documentId: extraction.documentId,
        pageNumber: input.sourcePage,
        boundingBox: input.boundingBoxes[0] ?? null,
        coordinateSystem: "normalized" as const,
        sourceText: input.selectedText,
        extractionMethod: input.method,
      };

      if (input.fieldPath.startsWith("lines.") && input.lineItemId) {
        const cell = input.fieldPath.split(".")[2]!;
        const lines = parseJsonArray<Record<string, unknown>>(
          extraction.linesJson,
          [],
        );
        const nextLines = lines.map((line) => {
          if (String(line.lineKey) !== input.lineItemId) return line;
          const quantity =
            cell === "quantity"
              ? (correctedValue as number | null)
              : typeof line.quantity === "number"
                ? line.quantity
                : null;
          const unitPrice =
            cell === "unitPrice"
              ? (correctedValue as number | null)
              : typeof line.unitPrice === "number"
                ? line.unitPrice
                : null;
          const lineTotal =
            cell === "lineTotal"
              ? (correctedValue as number | null)
              : cell === "quantity" || cell === "unitPrice"
                ? recalculateLineMajor(quantity, unitPrice)
                : typeof line.lineTotal === "number"
                  ? line.lineTotal
                  : null;
          return {
            ...line,
            [cell]: correctedValue,
            quantity,
            unitPrice,
            lineTotal,
            manuallyEdited: true,
            reviewStatus: "manually_corrected",
            sources: {
              ...((line.sources as Record<string, unknown> | undefined) ?? {}),
              [cell]: sourceLocation,
            },
          };
        });
        updates.linesJson = JSON.stringify(nextLines);
      } else if (extraction.extractionKind === "commercial_invoice") {
        if (
          input.fieldPath === "invoiceTotal" &&
          typeof correctedValue === "number"
        ) {
          updates.invoiceTotalMinor = Math.round(correctedValue * 100);
        } else {
          updates[input.fieldPath] = correctedValue;
        }
      } else if (isProductLineExtractionKind(extraction.extractionKind)) {
        updates[input.fieldPath] = correctedValue;
      } else {
        const transport = parseJsonObject<Record<string, unknown>>(
          extraction.transportJson,
          {},
        );
        transport[input.fieldPath] = correctedValue;
        transport.fieldStatuses = {
          ...((transport.fieldStatuses as Record<string, string>) ?? {}),
          [input.fieldPath]: "manually_corrected",
        };
        transport.fieldSources = {
          ...((transport.fieldSources as Record<string, unknown>) ?? {}),
          [input.fieldPath]: sourceLocation,
        };
        updates.transportJson = JSON.stringify(transport);
      }

      if (isPostgresProvider()) {
        await updateExtractionPostgres(extractionId, updates);
      } else {
        await database
          .update(documentExtractions)
          .set(updates)
          .where(eq(documentExtractions.id, extractionId));
      }

      const refreshed = await loadExtractionRow(extractionId);
      return {
        data: {
          mapping,
          extraction: mapExtraction(refreshed.extraction, refreshed.document),
        },
      };
    },

    async revertMapping(extractionId: string, mappingId: string) {
      const row = await loadExtractionRow(extractionId);
      if (row.extraction.status === "approved") {
        throw new HttpError(
          409,
          "Cannot revert mappings on an approved extraction",
        );
      }
      const mappings = parseJsonArray<ManualSourceMapping>(
        row.extraction.manualMappingsJson,
        [],
      );
      const target = mappings.find((item) => item.id === mappingId);
      if (!target || target.revertedAt) {
        throw new HttpError(404, "Mapping not found");
      }

      const now = new Date().toISOString();
      const nextMappings = mappings.map((item) =>
        item.id === mappingId ? { ...item, revertedAt: now } : item,
      );

      const updates: Record<string, unknown> = {
        manualMappingsJson: JSON.stringify(nextMappings),
        updatedAt: new Date(),
      };

      if (target.fieldPath.startsWith("lines.") && target.lineItemId) {
        const cell = target.fieldPath.split(".")[2]!;
        const lines = parseJsonArray<Record<string, unknown>>(
          row.extraction.linesJson,
          [],
        );
        updates.linesJson = JSON.stringify(
          lines.map((line) =>
            String(line.lineKey) === target.lineItemId
              ? { ...line, [cell]: target.originalValue ?? null }
              : line,
          ),
        );
      } else if (
        row.extraction.extractionKind === "commercial_invoice" &&
        target.fieldPath === "invoiceTotal"
      ) {
        updates.invoiceTotalMinor =
          typeof target.originalValue === "number"
            ? Math.round(target.originalValue * 100)
            : null;
      } else if (
        row.extraction.extractionKind === "commercial_invoice" ||
        isProductLineExtractionKind(row.extraction.extractionKind)
      ) {
        updates[target.fieldPath] = target.originalValue ?? null;
      } else {
        const transport = parseJsonObject<Record<string, unknown>>(
          row.extraction.transportJson,
          {},
        );
        transport[target.fieldPath] = target.originalValue ?? null;
        updates.transportJson = JSON.stringify(transport);
      }

      if (isPostgresProvider()) {
        await updateExtractionPostgres(extractionId, updates);
      } else {
        await database
          .update(documentExtractions)
          .set(updates)
          .where(eq(documentExtractions.id, extractionId));
      }

      const refreshed = await loadExtractionRow(extractionId);
      return {
        data: mapExtraction(refreshed.extraction, refreshed.document),
      };
    },

    async ocrRegion(extractionId: string, rawInput: unknown) {
      const input = parseOrThrow(regionOcrRequestSchema.safeParse(rawInput));
      const row = await loadExtractionRow(extractionId);
      const page = await documentsService.previewPage(
        row.extraction.documentId,
        input.pageNumber,
      );

      const { loadImage, createCanvas } = await import("@napi-rs/canvas");
      const image = await loadImage(page.buffer);
      const box = input.boundingBox;
      const sx = Math.floor(box.x * image.width);
      const sy = Math.floor(box.y * image.height);
      const sw = Math.max(1, Math.floor(box.width * image.width));
      const sh = Math.max(1, Math.floor(box.height * image.height));
      const maxEdge = 1800;
      const scale = Math.min(1, maxEdge / Math.max(sw, sh));
      const canvas = createCanvas(
        Math.max(1, Math.round(sw * scale)),
        Math.max(1, Math.round(sh * scale)),
      );
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      const crop = canvas.toBuffer("image/png");

      const engine = createTesseractOcr({ language: env.ocrLanguage });
      try {
        const recognized = await engine.recognize(crop, {
          psm: 7,
          strategyId: "region_ocr",
        });
        return {
          data: {
            text: (recognized.text ?? "").trim(),
            pageNumber: input.pageNumber,
            boundingBox: input.boundingBox,
            method: "region_ocr" as const,
            confidence: recognized.confidence,
          },
        };
      } finally {
        await engine.terminate().catch(() => undefined);
      }
    },
  };
}

export const manualMappingService = createManualMappingService();
