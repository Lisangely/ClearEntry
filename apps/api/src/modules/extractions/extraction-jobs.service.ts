import { and, desc, eq, inArray } from "drizzle-orm";
import {
  isProductLineExtractionKind,
  type DocumentType,
  type ExtractionJob,
  type ExtractionJobStatus,
  type CancelBrowserOcrInput,
  type StartAiScanInput,
  type SubmitBrowserOcrInput,
} from "@clearentry/shared";
import { env } from "../../config";
import {
  type Database,
  db as defaultDb,
} from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import {
  documentExtractions,
  documentOcrPages,
  documents,
  extractionJobs,
  shipments,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import {
  createDocumentStorage,
  getDocumentStorage,
} from "../../storage";
import type { ObjectStorage } from "../../storage/object-storage";
import { detectDocumentType } from "./detection/detect-document-type";
import {
  detectDocumentSegments,
  segmentFilename,
  type DocumentSegment,
} from "./detection/detect-document-segments";
import { splitPdfPages } from "./detection/split-pdf";
import { preprocessDocument } from "./preprocessing/preprocess-document";
import { createCompositeExtractionProvider } from "./providers/composite-provider";
import { createLocalDeterministicProvider } from "./providers/local-deterministic";
import { resolveConfiguredAiProvider } from "./providers/ai/resolve-ai-provider";
import type { DocumentAIProvider } from "./providers/ai/types";
import type { ExtractionProvider } from "./providers/types";
import {
  emptyPackingList,
  emptyTransportDocument,
  toMinorUnits,
  withPackingLinesSafe,
} from "./extraction-jobs.helpers";
import {
  findActiveJobForDocumentPostgres,
  findDocumentByIdPostgres,
  findDocumentWithShipmentPostgres,
  findJobPostgres,
  findLatestJobForDocumentPostgres,
  insertDocumentPostgres,
  insertJobPostgres,
  listJobsByStatusesPostgres,
  persistExtractionFromResultPostgres,
  updateDocumentNotesPostgres,
  updateJobPostgres,
} from "./extraction-jobs.postgres";
import {
  resolveEffectiveOcrProvider,
  resolveOcrRuntimePolicy,
} from "./ocr/ocr-runtime-policy";
import {
  combineBrowserOcrText,
  structureFromOcrText,
} from "./providers/structure-from-ocr-text";
import {
  shouldFallbackToEmbeddedPdfText,
  structureFromEmbeddedPdfBuffer,
} from "./providers/browser-ocr-pdf-fallback";
import { isSpreadsheetDocument } from "./spreadsheet-document";

async function getPdfPageTexts(
  buffer: Buffer,
): Promise<Array<{ pageNumber: number; text: string }>> {
  try {
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      const pages = result.pages ?? [];
      if (pages.length > 0) {
        return pages.map((page: { num?: number; pageNumber?: number; text?: string }, index: number) => ({
          pageNumber: page.num ?? page.pageNumber ?? index + 1,
          text: String(page.text ?? ""),
        }));
      }
      const text = String(result.text ?? "");
      return text
        ? [{ pageNumber: 1, text }]
        : [];
    } finally {
      await parser.destroy();
    }
  } catch {
    return [];
  }
}

const ACTIVE_JOB_STATUSES: ExtractionJobStatus[] = [
  "pending",
  "preparing",
  "extracting_text",
  "ai_processing",
  "validating",
];

/** Mid-flight statuses that cannot safely resume after process restart. */
const INTERRUPTED_JOB_STATUSES: ExtractionJobStatus[] = [
  "preparing",
  "extracting_text",
  "ai_processing",
  "validating",
];

const ORPHAN_INTERRUPT_MESSAGE =
  "Scan interrupted: server restarted during OCR. Click Scan Document again.";

/** How long a mid-flight job may sit without an in-memory worker before we fail it. */
const ORPHAN_STALE_MS = 90_000;
/** Browser OCR waiting for the SPA: fail if the client never submits/cancels. */
const BROWSER_OCR_WAITING_STALE_MS = 3 * 60_000;

function isBrowserOcrWaitingJob(
  job: Pick<typeof extractionJobs.$inferSelect, "provider" | "status">,
) {
  return (
    job.provider === "browser_ocr" &&
    (job.status as ExtractionJobStatus) === "extracting_text"
  );
}

function parseJsonArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function parseJsonObject(
  value: string | null | undefined,
): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Keep job errors short for UI toasts — never dump SQL params / OCR payloads. */
function summarizeJobError(error: unknown, maxLen = 400): string {
  const raw =
    error instanceof Error ? error.message : "Unexpected job failure";
  let message = raw.replace(/\s+/g, " ").trim();
  if (
    /manual_mappings_json/i.test(message) &&
    (/no such column/i.test(message) || /Failed query:/i.test(message))
  ) {
    return "Database is missing migration 0013 (manual_mappings_json). Restart the API so migrations apply, then Scan Document again.";
  }
  if (/Failed query:\s*insert into "document_extractions"/i.test(message)) {
    const sqliteHint =
      message.match(/SqliteError:\s*([^\n]+)/i)?.[1] ??
      message.match(/no such column:\s*\w+/i)?.[0] ??
      message.match(/CHECK constraint failed:\s*\w+/i)?.[0] ??
      "insert into document_extractions failed";
    message = `Could not save extraction result (${sqliteHint}).`;
  }
  if (message.length > maxLen) {
    message = `${message.slice(0, maxLen - 1)}…`;
  }
  return message;
}

function mapJob(row: typeof extractionJobs.$inferSelect): ExtractionJob {
  return {
    id: row.id,
    documentId: row.documentId,
    shipmentId: row.shipmentId,
    status: row.status as ExtractionJobStatus,
    provider: (row.provider as ExtractionJob["provider"]) ?? null,
    model: row.model,
    documentType: row.documentType,
    detectionMethod: row.detectionMethod as ExtractionJob["detectionMethod"],
    detectionWarnings: parseJsonArray(row.detectionWarningsJson),
    progressLabel: row.progressLabel,
    attemptCount: row.attemptCount,
    maxAttempts: row.maxAttempts,
    errorMessage: row.errorMessage
      ? summarizeJobError(new Error(row.errorMessage))
      : null,
    extractionId: row.extractionId,
    preprocessingJson: parseJsonObject(row.preprocessingJson),
    usageJson: parseJsonObject(row.usageJson),
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function progressForStatus(status: ExtractionJobStatus) {
  switch (status) {
    case "pending":
      return "Pending";
    case "preparing":
      return "Preparing Document";
    case "extracting_text":
      return "Extracting Text";
    case "ai_processing":
      return "AI Processing";
    case "validating":
      return "Validating Results";
    case "completed":
    case "partial":
      return "Ready for Review";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    default:
      return "Pending";
  }
}

export function createExtractionJobsService(options?: {
  database?: Database;
  storage?: ObjectStorage;
  aiProvider?: DocumentAIProvider | null;
  deterministicProvider?: ExtractionProvider;
  /** When true, process jobs inline (tests). Default schedules microtask. */
  processInline?: boolean;
}) {
  const database = options?.database ?? defaultDb;
  const storage = options?.storage ?? getDocumentStorage();
  const deterministic =
    options?.deterministicProvider ?? createLocalDeterministicProvider();
  const aiProvider =
    options?.aiProvider === undefined
      ? resolveConfiguredAiProvider()
      : options.aiProvider;
  const processInline = options?.processInline ?? false;
  const inFlight = new Set<string>();

  async function updateJob(
    jobId: string,
    patch: Partial<typeof extractionJobs.$inferInsert>,
  ) {
    if (isPostgresProvider()) {
      await updateJobPostgres(jobId, {
        status: patch.status,
        progressLabel: patch.progressLabel,
        attemptCount: patch.attemptCount,
        startedAt: patch.startedAt,
        finishedAt: patch.finishedAt,
        errorMessage: patch.errorMessage,
        preprocessingJson: patch.preprocessingJson,
        provider: patch.provider,
        model: patch.model,
        extractionId: patch.extractionId,
        usageJson: patch.usageJson,
      });
      return;
    }
    const now = new Date();
    await database
      .update(extractionJobs)
      .set({ ...patch, updatedAt: now })
      .where(eq(extractionJobs.id, jobId));
  }

  async function findJob(jobId: string) {
    if (isPostgresProvider()) {
      return findJobPostgres(jobId);
    }
    const rows = await database
      .select()
      .from(extractionJobs)
      .where(eq(extractionJobs.id, jobId))
      .limit(1);
    return rows[0] ?? null;
  }

  async function persistExtractionFromResult(input: {
    documentId: string;
    shipmentId: string;
    documentType: string;
    originalFilename: string;
    mimeType: string;
    jobId: string;
    detectionMethod: string;
    detectionWarnings: string[];
    result: Awaited<
      ReturnType<ExtractionProvider["extract"]>
    >;
    durationMs: number;
  }) {
    if (isPostgresProvider()) {
      return persistExtractionFromResultPostgres({
        documentId: input.documentId,
        shipmentId: input.shipmentId,
        documentType: input.documentType,
        jobId: input.jobId,
        detectionMethod: input.detectionMethod,
        detectionWarnings: input.detectionWarnings,
        result: input.result,
        durationMs: input.durationMs,
      });
    }

    const id = createId();
    const now = new Date();
    const result = input.result;
    const kind = result.extractionKind;
    const packingList = isProductLineExtractionKind(kind)
      ? {
          ...(result.packingList ?? emptyPackingList()),
          lines: withPackingLinesSafe(result.packingList?.lines ?? []),
        }
      : null;
    const transport =
      kind === "bill_of_lading" ||
      kind === "air_waybill" ||
      kind === "transport_document"
        ? (result.transport ?? emptyTransportDocument())
        : null;
    const invoice = {
      ...result.invoice,
      countryOfOrigin: result.invoice.countryOfOrigin ?? null,
      lines: result.invoice.lines,
    };

    await database.insert(documentExtractions).values({
      id,
      documentId: input.documentId,
      shipmentId: input.shipmentId,
      status: result.status === "ready_for_review" ? "ready_for_review" : result.status,
      provider: result.provider,
      format: result.format,
      extractionKind: kind,
      invoiceNumber:
        kind === "commercial_invoice" ? invoice.invoiceNumber : null,
      invoiceDate: kind === "commercial_invoice" ? invoice.invoiceDate : null,
      supplier: isProductLineExtractionKind(kind)
        ? packingList!.supplier
        : kind === "bill_of_lading" || kind === "air_waybill"
          ? transport!.shipper
          : invoice.supplier,
      consignee: isProductLineExtractionKind(kind)
        ? packingList!.consignee
        : kind === "bill_of_lading" || kind === "air_waybill"
          ? transport!.consignee
          : invoice.consignee,
      currency: kind === "commercial_invoice" ? invoice.currency : null,
      countryOfOrigin: isProductLineExtractionKind(kind)
        ? packingList!.countryOfOrigin
        : invoice.countryOfOrigin ?? null,
      invoiceTotalMinor:
        kind === "commercial_invoice" && invoice.invoiceTotal != null
          ? toMinorUnits(invoice.invoiceTotal)
          : null,
      packingListNumber: packingList?.packingListNumber ?? null,
      packingListDate: packingList?.packingListDate ?? null,
      shipmentReference: packingList?.shipmentReference ?? null,
      totalPackages:
        packingList?.totalPackages ?? transport?.totalPackages ?? null,
      totalGrossWeight:
        packingList?.totalGrossWeight ?? transport?.grossWeight ?? null,
      totalNetWeight: packingList?.totalNetWeight ?? null,
      weightUnit: packingList?.weightUnit ?? transport?.weightUnit ?? null,
      linesJson: JSON.stringify(
        isProductLineExtractionKind(kind) ? packingList!.lines : invoice.lines,
      ),
      originalInvoiceJson: JSON.stringify(
        kind === "commercial_invoice"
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
      originalPackingJson: isProductLineExtractionKind(kind)
        ? JSON.stringify(packingList)
        : null,
      transportJson: transport ? JSON.stringify(transport) : null,
      originalTransportJson: transport ? JSON.stringify(transport) : null,
      jobId: input.jobId,
      modelId: result.modelId ?? null,
      detectedDocumentType: input.documentType,
      confirmedDocumentType: input.documentType,
      detectionMethod: input.detectionMethod,
      detectionWarningsJson: JSON.stringify(input.detectionWarnings),
      processingDurationMs: input.durationMs,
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
    });

    if (result.ocrPages && result.ocrPages.length > 0) {
      for (const page of result.ocrPages) {
        await database.insert(documentOcrPages).values({
          id: createId(),
          documentId: input.documentId,
          extractionId: id,
          jobId: input.jobId,
          pageNumber: page.pageNumber,
          extractionMethod: page.method,
          extractedText: page.text || null,
          processingStatus: page.status,
          warningsJson: JSON.stringify(page.warnings),
          pageWidth: page.pageWidth ?? null,
          pageHeight: page.pageHeight ?? null,
          meanConfidence: page.meanConfidence ?? null,
          hasSpatialData: Boolean(page.hasSpatialData),
          segmentsJson: JSON.stringify(page.segments ?? []),
          preprocessAppliedJson: JSON.stringify(page.preprocessApplied ?? []),
          processedAt: new Date(page.processedAt),
          createdAt: now,
        });
      }
    }

    return id;
  }

  async function processJob(jobId: string) {
    if (inFlight.has(jobId)) {
      return;
    }
    inFlight.add(jobId);
    const started = Date.now();

    try {
      const job = await findJob(jobId);
      if (!job) return;
      if (!ACTIVE_JOB_STATUSES.includes(job.status as ExtractionJobStatus)) {
        return;
      }

      await updateJob(jobId, {
        status: "preparing",
        progressLabel: progressForStatus("preparing"),
        attemptCount: job.attemptCount + 1,
        startedAt: job.startedAt ?? new Date(),
        errorMessage: null,
      });

      const document = isPostgresProvider()
        ? await findDocumentByIdPostgres(job.documentId)
        : (
            await database
              .select()
              .from(documents)
              .where(eq(documents.id, job.documentId))
              .limit(1)
          )[0] ?? null;
      if (!document) {
        await updateJob(jobId, {
          status: "failed",
          progressLabel: progressForStatus("failed"),
          errorMessage: "Document not found",
          finishedAt: new Date(),
        });
        return;
      }

      const buffer = await storage.getObject(document.storageKey);

      await updateJob(jobId, {
        status: "extracting_text",
        progressLabel: progressForStatus("extracting_text"),
      });

      const ocrPolicy = resolveOcrRuntimePolicy();
      const preprocess = await preprocessDocument({
        buffer,
        mimeType: document.mimeType,
        originalFilename: document.originalFilename,
        maxBytes: env.maxUploadBytes,
        maxPages: ocrPolicy.maxPages,
      });

      await updateJob(jobId, {
        preprocessingJson: JSON.stringify({
          format: preprocess.format,
          status: preprocess.status,
          pageCount: preprocess.pageCount,
          hasExtractableText: preprocess.hasExtractableText,
          contentHash: preprocess.contentHash,
          warnings: preprocess.warnings,
          errors: preprocess.errors,
        }),
      });

      if (preprocess.status === "corrupted" || preprocess.status === "unsupported") {
        await updateJob(jobId, {
          status: "failed",
          progressLabel: progressForStatus("failed"),
          errorMessage: preprocess.errors.join(" ") || "Preprocessing failed",
          finishedAt: new Date(),
        });
        return;
      }

      // AI is opt-in via env, OR when a provider is explicitly injected (tests).
      const aiExplicitlyInjected = options?.aiProvider !== undefined;
      const useAi = Boolean(
        aiProvider && (env.aiExtractionEnabled || aiExplicitlyInjected),
      );
      await updateJob(jobId, {
        status: useAi ? "ai_processing" : "extracting_text",
        progressLabel: useAi
          ? progressForStatus("ai_processing")
          : (preprocess.pageCount ?? 0) > 1
            ? `Running Local OCR (${preprocess.pageCount} pages)`
            : "Running Local OCR",
        provider: useAi ? aiProvider!.id : "local_ocr",
        model: useAi ? env.aiModel : null,
      });

      const provider = createCompositeExtractionProvider({
        deterministic,
        ai: aiProvider,
        // Prefer local OCR by default; Vision AI when enabled or injected for tests.
        preferAi: useAi,
      });

      const result = await provider.extract({
        buffer,
        mimeType: document.mimeType,
        originalFilename: document.originalFilename,
        documentType: job.documentType,
        documentId: document.id,
      });

      await updateJob(jobId, {
        status: "validating",
        progressLabel: progressForStatus("validating"),
        provider: result.provider,
        model: result.modelId ?? null,
      });

      if (result.status === "failed" || result.status === "unsupported") {
        const message =
          result.errors.map((item) => item.message).join(" ") ||
          "Extraction failed";
        const canRetry = job.attemptCount + 1 < job.maxAttempts;
        await updateJob(jobId, {
          status: canRetry ? "pending" : "failed",
          progressLabel: canRetry
            ? progressForStatus("pending")
            : progressForStatus("failed"),
          errorMessage: message,
          finishedAt: canRetry ? null : new Date(),
          usageJson: result.usage ? JSON.stringify(result.usage) : null,
        });
        if (canRetry && !processInline) {
          queueMicrotask(() => {
            void processJob(jobId);
          });
        }
        return;
      }

      const alreadySplit = Boolean(
        document.notes?.includes("Auto-split into:") ||
          document.notes?.startsWith("Auto-split from "),
      );
      if (
        !alreadySplit &&
        document.mimeType === "application/pdf" &&
        (result.ocrPages?.length ?? 0) > 1
      ) {
        const pageTexts =
          result.ocrPages!.map((page) => ({
            pageNumber: page.pageNumber,
            text: page.text ?? "",
          })) ?? (await getPdfPageTexts(buffer));
        const plan = detectDocumentSegments(pageTexts);
        if (plan.shouldSplit) {
          await splitPacketAndEnqueue({
            parentDocument: document,
            buffer,
            segments: plan.segments,
            parentJobId: jobId,
          });
          return;
        }
      } else if (
        !alreadySplit &&
        document.mimeType === "application/pdf" &&
        !result.ocrPages?.length
      ) {
        const pageTexts = await getPdfPageTexts(buffer);
        if (pageTexts.length > 1) {
          const plan = detectDocumentSegments(pageTexts);
          if (plan.shouldSplit) {
            await splitPacketAndEnqueue({
              parentDocument: document,
              buffer,
              segments: plan.segments,
              parentJobId: jobId,
            });
            return;
          }
        }
      }

      const extractionId = await persistExtractionFromResult({
        documentId: document.id,
        shipmentId: document.shipmentId,
        documentType: job.documentType,
        originalFilename: document.originalFilename,
        mimeType: document.mimeType,
        jobId,
        detectionMethod: job.detectionMethod,
        detectionWarnings: parseJsonArray(job.detectionWarningsJson),
        result,
        durationMs: Date.now() - started,
      });

      const partial =
        result.warnings.length > 0 || result.missingFields.length > 0;

      await updateJob(jobId, {
        status: partial ? "partial" : "completed",
        progressLabel: progressForStatus(partial ? "partial" : "completed"),
        extractionId,
        finishedAt: new Date(),
        usageJson: result.usage ? JSON.stringify(result.usage) : null,
        errorMessage: null,
      });
    } catch (error) {
      await updateJob(jobId, {
        status: "failed",
        progressLabel: progressForStatus("failed"),
        errorMessage: summarizeJobError(error),
        finishedAt: new Date(),
      });
    } finally {
      inFlight.delete(jobId);
    }
  }

  function schedule(jobId: string) {
    if (processInline) {
      return processJob(jobId);
    }
    // setTimeout(0) lets the HTTP 202 response flush before OCR/CPU work starts
    // on Render Free (avoids proxy 502 while the event loop is busy).
    setTimeout(() => {
      void processJob(jobId);
    }, 0);
    return Promise.resolve();
  }

  async function failInterruptedJob(
    jobId: string,
    message = ORPHAN_INTERRUPT_MESSAGE,
  ) {
    await updateJob(jobId, {
      status: "failed",
      progressLabel: progressForStatus("failed"),
      errorMessage: message,
      finishedAt: new Date(),
    });
  }

  /**
   * After API restart, in-memory OCR workers are gone. Mid-flight DB rows would
   * otherwise stay “Running Local OCR / Scanning…” forever (or get re-scheduled
   * into another Free OOM/restart loop). Fail those; resume only `pending`.
   */
  async function reclaimOrphanedJobsOnBoot() {
    try {
      const active = isPostgresProvider()
        ? await listJobsByStatusesPostgres(ACTIVE_JOB_STATUSES, 100)
        : await database
            .select()
            .from(extractionJobs)
            .where(inArray(extractionJobs.status, ACTIVE_JOB_STATUSES))
            .limit(100);

      let failed = 0;
      let resumed = 0;
      for (const job of active) {
        const status = job.status as ExtractionJobStatus;
        if (isBrowserOcrWaitingJob(job)) {
          const updatedAtMs = job.updatedAt?.getTime?.() ?? 0;
          const staleMs = Date.now() - updatedAtMs;
          if (staleMs > BROWSER_OCR_WAITING_STALE_MS) {
            await updateJob(job.id, {
              status: "failed",
              progressLabel: progressForStatus("failed"),
              finishedAt: new Date(),
              errorMessage:
                "Browser OCR timed out waiting for this device. Click Scan Document again.",
            });
            failed += 1;
          }
          continue;
        }
        if (status === "pending") {
          await schedule(job.id);
          resumed += 1;
          continue;
        }
        if (INTERRUPTED_JOB_STATUSES.includes(status)) {
          await failInterruptedJob(job.id);
          failed += 1;
        }
      }
      if (failed > 0 || resumed > 0) {
        console.log(
          `Extraction jobs reclaim on boot: failed=${failed} resumedPending=${resumed}`,
        );
      }
      return { failed, resumed };
    } catch (error) {
      console.error("Extraction jobs reclaim on boot failed", error);
      return { failed: 0, resumed: 0 };
    }
  }

  async function ensureJobWorker(job: typeof extractionJobs.$inferSelect) {
    const status = job.status as ExtractionJobStatus;
    if (isBrowserOcrWaitingJob(job)) {
      const updatedAtMs = job.updatedAt?.getTime?.() ?? 0;
      const staleMs = Date.now() - updatedAtMs;
      if (staleMs > BROWSER_OCR_WAITING_STALE_MS) {
        await updateJob(job.id, {
          status: "failed",
          progressLabel: progressForStatus("failed"),
          finishedAt: new Date(),
          errorMessage:
            "Browser OCR timed out waiting for this device. Click Scan Document again.",
        });
        return (await findJob(job.id)) ?? job;
      }
      return job;
    }
    if (!ACTIVE_JOB_STATUSES.includes(status)) {
      return job;
    }
    if (inFlight.has(job.id)) {
      return job;
    }
    if (status === "pending") {
      await schedule(job.id);
      return (await findJob(job.id)) ?? job;
    }
    // Mid-flight without an in-memory worker: either resume briefly-fresh jobs
    // or fail stale zombies left by a Free restart.
    const updatedAtMs = job.updatedAt?.getTime?.() ?? 0;
    const staleMs = Date.now() - updatedAtMs;
    if (staleMs > ORPHAN_STALE_MS) {
      await failInterruptedJob(job.id);
      return (await findJob(job.id)) ?? job;
    }
    await schedule(job.id);
    return (await findJob(job.id)) ?? job;
  }

  async function splitPacketAndEnqueue(input: {
    parentDocument: {
      id: string;
      shipmentId: string;
      originalFilename: string;
    };
    buffer: Buffer;
    segments: DocumentSegment[];
    parentJobId: string;
  }) {
    const now = new Date();
    const created: Array<{ documentId: string; jobId: string; label: string }> =
      [];

    for (const segment of input.segments) {
      const childBuffer = await splitPdfPages(
        input.buffer,
        segment.pageNumbers,
      );
      const childId = createId();
      const filename = segmentFilename(
        input.parentDocument.originalFilename,
        segment,
      );
      const storageKey = `shipments/${input.parentDocument.shipmentId}/${childId}.pdf`;
      await storage.putObject(storageKey, childBuffer);

      try {
        if (isPostgresProvider()) {
          await insertDocumentPostgres({
            id: childId,
            shipmentId: input.parentDocument.shipmentId,
            documentType: segment.documentType,
            originalFilename: filename,
            storageKey,
            mimeType: "application/pdf",
            fileSize: childBuffer.length,
            notes: `Auto-split from ${input.parentDocument.originalFilename} (pages ${segment.startPage}-${segment.endPage})`,
            uploadedAt: now,
          });
        } else {
          await database.insert(documents).values({
            id: childId,
            shipmentId: input.parentDocument.shipmentId,
            documentType: segment.documentType,
            originalFilename: filename,
            storageKey,
            mimeType: "application/pdf",
            fileSize: childBuffer.length,
            notes: `Auto-split from ${input.parentDocument.originalFilename} (pages ${segment.startPage}-${segment.endPage})`,
            uploadedAt: now,
          });
        }
      } catch (error) {
        await storage.deleteObject(storageKey);
        throw error;
      }

      const childJobId = createId();
      if (isPostgresProvider()) {
        await insertJobPostgres({
          id: childJobId,
          documentId: childId,
          shipmentId: input.parentDocument.shipmentId,
          status: "pending",
          provider: null,
          model: null,
          documentType: segment.documentType,
          detectionMethod: "text_heuristic",
          detectionWarningsJson: JSON.stringify([
            `Auto-split from multi-document packet (${segment.documentType}, pages ${segment.startPage}-${segment.endPage}).`,
          ]),
          progressLabel: progressForStatus("pending"),
          attemptCount: 0,
          maxAttempts: env.aiMaxAttempts,
          errorMessage: null,
          extractionId: null,
          preprocessingJson: null,
          usageJson: null,
          force: true,
          startedAt: null,
          finishedAt: null,
          createdAt: now,
          updatedAt: now,
        });
      } else {
        await database.insert(extractionJobs).values({
          id: childJobId,
          documentId: childId,
          shipmentId: input.parentDocument.shipmentId,
          status: "pending",
          provider: null,
          model: null,
          documentType: segment.documentType,
          detectionMethod: "text_heuristic",
          detectionWarningsJson: JSON.stringify([
            `Auto-split from multi-document packet (${segment.documentType}, pages ${segment.startPage}-${segment.endPage}).`,
          ]),
          progressLabel: progressForStatus("pending"),
          attemptCount: 0,
          maxAttempts: env.aiMaxAttempts,
          errorMessage: null,
          extractionId: null,
          preprocessingJson: null,
          usageJson: null,
          force: true,
          startedAt: null,
          finishedAt: null,
          createdAt: now,
          updatedAt: now,
        });
      }

      created.push({
        documentId: childId,
        jobId: childJobId,
        label: `${segment.documentType} p${segment.startPage}-${segment.endPage}`,
      });
    }

    const parentNotes = `Original multi-document packet. Auto-split into: ${created
      .map((item) => item.label)
      .join(", ")}.`;
    if (isPostgresProvider()) {
      await updateDocumentNotesPostgres(input.parentDocument.id, {
        documentType: "other",
        notes: parentNotes,
      });
    } else {
      await database
        .update(documents)
        .set({
          documentType: "other",
          notes: parentNotes,
        })
        .where(eq(documents.id, input.parentDocument.id));
    }

    await updateJob(input.parentJobId, {
      status: "completed",
      progressLabel: `Split into ${created.length} documents`,
      errorMessage: null,
      finishedAt: new Date(),
      usageJson: JSON.stringify({
        splitDocumentIds: created.map((item) => item.documentId),
        segments: input.segments.map((segment) => ({
          documentType: segment.documentType,
          pages: segment.pageNumbers,
        })),
      }),
    });

    for (const child of created) {
      await schedule(child.jobId);
    }

    return created;
  }

  return {
    async getSettings() {
      const { getAiSettingsPublic } = await import(
        "./providers/ai/resolve-ai-provider"
      );
      return { data: getAiSettingsPublic() };
    },

    async getJob(jobId: string) {
      const job = await findJob(jobId);
      if (!job) {
        throw new HttpError(404, "Extraction job not found");
      }
      const ensured = await ensureJobWorker(job);
      return { data: mapJob(ensured) };
    },

    async getLatestForDocument(documentId: string) {
      const latestJob = isPostgresProvider()
        ? await findLatestJobForDocumentPostgres(documentId)
        : (
            await database
              .select()
              .from(extractionJobs)
              .where(eq(extractionJobs.documentId, documentId))
              .orderBy(desc(extractionJobs.createdAt))
              .limit(1)
          )[0] ?? null;
      if (!latestJob) {
        throw new HttpError(404, "No extraction job found for document");
      }
      const ensured = await ensureJobWorker(latestJob);
      return { data: mapJob(ensured) };
    },

    reclaimOrphanedJobsOnBoot,

    async startScan(documentId: string, input: StartAiScanInput = { force: false }) {
      const existing = isPostgresProvider()
        ? await findDocumentWithShipmentPostgres(documentId)
        : (
            await database
              .select({
                document: documents,
                shipmentReference: shipments.reference,
              })
              .from(documents)
              .innerJoin(shipments, eq(shipments.id, documents.shipmentId))
              .where(eq(documents.id, documentId))
              .limit(1)
          )[0] ?? null;
      if (!existing) {
        throw new HttpError(404, "Document not found");
      }

      if (!input.force) {
        const active = isPostgresProvider()
          ? await findActiveJobForDocumentPostgres(
              documentId,
              ACTIVE_JOB_STATUSES,
            )
          : (
              await database
                .select()
                .from(extractionJobs)
                .where(
                  and(
                    eq(extractionJobs.documentId, documentId),
                    inArray(extractionJobs.status, ACTIVE_JOB_STATUSES),
                  ),
                )
                .limit(1)
            )[0] ?? null;
        if (active) {
          // Pending → resume. Stale mid-flight → fail (avoid Free restart loops).
          const latest = await ensureJobWorker(active);
          return { data: mapJob(latest) };
        }
      }

      // Fast enqueue: do NOT download/preprocess the blob on the request path.
      // Sync preprocess on large PDFs blocked Render Free long enough for proxy 502.
      // Full preprocess + OCR run inside processJob after 202 is returned.
      const confirmedType = (input.documentType ??
        existing.document.documentType) as DocumentType;
      const detection = detectDocumentType({
        originalFilename: existing.document.originalFilename,
        userSelectedType: confirmedType,
        text: "",
      });

      if (
        detection.requiresUserConfirmation &&
        !input.documentType &&
        (confirmedType === "other" || detection.detectedType === "unknown")
      ) {
        throw new HttpError(
          409,
          "Document type could not be confirmed. Select a document category before scanning with AI.",
        );
      }

      const documentType =
        input.documentType ??
        (detection.detectedType === "unknown"
          ? existing.document.documentType
          : detection.detectedType);

      const now = new Date();
      const id = createId();
      const spreadsheet = isSpreadsheetDocument(existing.document);
      // Free/browser OCR is for PDF/image only. XLSX/XLS/CSV always use the
      // deterministic spreadsheet path inside processJob (no Tesseract).
      const useBrowserOcr =
        !spreadsheet && resolveEffectiveOcrProvider() === "browser";
      const jobValues = {
        id,
        documentId: existing.document.id,
        shipmentId: existing.document.shipmentId,
        status: useBrowserOcr ? "extracting_text" : "pending",
        provider: useBrowserOcr ? "browser_ocr" : null,
        model: null,
        documentType,
        detectionMethod: detection.method,
        detectionWarningsJson: JSON.stringify(
          useBrowserOcr
            ? [
                ...detection.warnings,
                "Waiting for browser-side OCR (no server Tesseract).",
              ]
            : spreadsheet
              ? [
                  ...detection.warnings,
                  "Queued for spreadsheet cell parsing (Browser OCR skipped).",
                ]
              : [
                  ...detection.warnings,
                  "Queued for background OCR (preprocess deferred from request path).",
                ],
        ),
        progressLabel: useBrowserOcr
          ? "Waiting for browser OCR"
          : progressForStatus("pending"),
        attemptCount: 0,
        maxAttempts: env.aiMaxAttempts,
        errorMessage: null,
        extractionId: null,
        preprocessingJson: null,
        usageJson: null,
        force: Boolean(input.force),
        startedAt: useBrowserOcr ? now : null,
        finishedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      if (isPostgresProvider()) {
        await insertJobPostgres(jobValues);
      } else {
        await database.insert(extractionJobs).values(jobValues);
      }

      if (!useBrowserOcr) {
        await schedule(id);
      }
      const created = await findJob(id);
      if (!created) {
        throw new HttpError(500, "Extraction job was not created");
      }
      return { data: mapJob(created) };
    },


    async submitBrowserOcrResult(
      documentId: string,
      input: SubmitBrowserOcrInput,
    ) {
      const document = isPostgresProvider()
        ? await findDocumentByIdPostgres(documentId)
        : (
            await database
              .select()
              .from(documents)
              .where(eq(documents.id, documentId))
              .limit(1)
          )[0] ?? null;
      if (!document) {
        throw new HttpError(404, "Document not found");
      }

      if (!input.cancelled && input.pages.length === 0) {
        throw new HttpError(400, "Browser OCR pages are required unless cancelling");
      }

      if (input.pages.length > env.ocrMaxPages) {
        throw new HttpError(
          400,
          `Browser OCR exceeds server limit of ${env.ocrMaxPages} pages`,
        );
      }

      const started = Date.now();
      let job =
        input.jobId != null
          ? await findJob(input.jobId)
          : input.force
            ? null
            : isPostgresProvider()
              ? await findActiveJobForDocumentPostgres(
                  documentId,
                  ACTIVE_JOB_STATUSES,
                )
              : (
                  await database
                    .select()
                    .from(extractionJobs)
                    .where(
                      and(
                        eq(extractionJobs.documentId, documentId),
                        inArray(extractionJobs.status, ACTIVE_JOB_STATUSES),
                        eq(extractionJobs.provider, "browser_ocr"),
                      ),
                    )
                    .orderBy(desc(extractionJobs.createdAt))
                    .limit(1)
                )[0] ?? null;

      if (job && job.documentId !== documentId) {
        throw new HttpError(400, "Job does not belong to this document");
      }

      if (!job) {
        const now = new Date();
        const id = createId();
        const jobValues = {
          id,
          documentId: document.id,
          shipmentId: document.shipmentId,
          status: "extracting_text",
          provider: "browser_ocr",
          model: null,
          documentType: document.documentType,
          detectionMethod: "user_selected",
          detectionWarningsJson: "[]",
          progressLabel: "Waiting for browser OCR",
          attemptCount: 0,
          maxAttempts: env.aiMaxAttempts,
          errorMessage: null,
          extractionId: null,
          preprocessingJson: null,
          usageJson: null,
          force: Boolean(input.force),
          startedAt: now,
          finishedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        if (isPostgresProvider()) {
          await insertJobPostgres(jobValues);
        } else {
          await database.insert(extractionJobs).values(jobValues);
        }
        job = (await findJob(id))!;
      }

      if (input.cancelled) {
        await updateJob(job.id, {
          status: "cancelled",
          progressLabel: progressForStatus("cancelled"),
          finishedAt: new Date(),
          errorMessage: null,
        });
        const cancelled = await findJob(job.id);
        return { data: mapJob(cancelled!) };
      }

      if (input.progressLabel) {
        await updateJob(job.id, {
          progressLabel: input.progressLabel,
        });
      }

      const combinedText = combineBrowserOcrText(input.pages);
      let result = structureFromOcrText({
        combinedText,
        documentType: job.documentType,
        originalFilename: document.originalFilename,
        documentId: document.id,
        ocrPages: input.pages,
        format: document.mimeType === "application/pdf" ? "pdf" : undefined,
      });

      // Free Browser OCR often destroys digital PDF tabs → 0 packing lines.
      // Fall back to embedded PDF text (same path as Extract Data) when empty.
      if (shouldFallbackToEmbeddedPdfText(result, document.mimeType)) {
        try {
          const buffer = await storage.getObject(document.storageKey);
          result = await structureFromEmbeddedPdfBuffer({
            buffer,
            documentType: job.documentType,
            originalFilename: document.originalFilename,
            documentId: document.id,
            browserResult: result,
          });
        } catch {
          // Keep browser OCR structuring when storage/PDF text read fails.
        }
      }

      const extractionId = await persistExtractionFromResult({
        documentId: document.id,
        shipmentId: document.shipmentId,
        documentType: job.documentType,
        originalFilename: document.originalFilename,
        mimeType: document.mimeType,
        jobId: job.id,
        detectionMethod: job.detectionMethod,
        detectionWarnings: parseJsonArray(job.detectionWarningsJson),
        result,
        durationMs: Date.now() - started,
      });

      const partial =
        result.warnings.length > 0 || result.missingFields.length > 0;
      const failed = result.status === "failed" || result.status === "unsupported";

      await updateJob(job.id, {
        status: failed ? "failed" : partial ? "partial" : "completed",
        progressLabel: progressForStatus(
          failed ? "failed" : partial ? "partial" : "completed",
        ),
        provider: "browser_ocr",
        extractionId,
        finishedAt: new Date(),
        errorMessage: failed
          ? result.errors.map((issue) => issue.message).join(" ") ||
            "Browser OCR structuring failed"
          : null,
      });

      const updated = await findJob(job.id);
      return { data: mapJob(updated!) };
    },

    async cancelBrowserOcrJob(documentId: string, input: CancelBrowserOcrInput = {}) {
      const document = isPostgresProvider()
        ? await findDocumentByIdPostgres(documentId)
        : (
            await database
              .select()
              .from(documents)
              .where(eq(documents.id, documentId))
              .limit(1)
          )[0] ?? null;
      if (!document) {
        throw new HttpError(404, "Document not found");
      }

      let job = input.jobId ? await findJob(input.jobId) : null;
      if (!job) {
        job = isPostgresProvider()
          ? await findActiveJobForDocumentPostgres(
              documentId,
              ACTIVE_JOB_STATUSES,
            )
          : (
              await database
                .select()
                .from(extractionJobs)
                .where(
                  and(
                    eq(extractionJobs.documentId, documentId),
                    inArray(extractionJobs.status, ACTIVE_JOB_STATUSES),
                    eq(extractionJobs.provider, "browser_ocr"),
                  ),
                )
                .orderBy(desc(extractionJobs.createdAt))
                .limit(1)
            )[0] ?? null;
      }

      if (!job) {
        throw new HttpError(404, "No active browser OCR job found for document");
      }
      if (job.documentId !== documentId) {
        throw new HttpError(400, "Job does not belong to this document");
      }

      const asFailed = Boolean(input.asFailed);
      const errorMessage =
        typeof input.errorMessage === "string" && input.errorMessage.trim()
          ? input.errorMessage.trim().slice(0, 500)
          : asFailed
            ? "Browser OCR failed on this device. Click Scan Document again."
            : null;
      await updateJob(job.id, {
        status: asFailed ? "failed" : "cancelled",
        progressLabel: progressForStatus(asFailed ? "failed" : "cancelled"),
        finishedAt: new Date(),
        errorMessage,
      });
      const updated = await findJob(job.id);
      return { data: mapJob(updated!) };
    },

    /** Exposed for tests. */
    processJob,
  };
}

export function createExtractionJobsServiceWithRoots(options: {
  database: Database;
  documentsRoot: string;
  aiProvider?: DocumentAIProvider | null;
  processInline?: boolean;
}) {
  return createExtractionJobsService({
    database: options.database,
    storage: createDocumentStorage(options.documentsRoot),
    aiProvider: options.aiProvider,
    processInline: options.processInline,
  });
}

export const extractionJobsService = createExtractionJobsService();
