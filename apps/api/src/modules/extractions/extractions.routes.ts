import {
  applyTransportFieldsSchema,
  cancelBrowserOcrSchema,
  importExtractionSchema,
  rejectExtractionSchema,
  startAiScanSchema,
  submitBrowserOcrSchema,
  updateExtractionDraftSchema,
  updatePackingListDraftSchema,
  updateTransportDraftSchema,
} from "@clearentry/shared";
import { Hono } from "hono";
import type { Database } from "../../database/client";
import { parseOrThrow } from "../../lib/parse";
import {
  createExtractionJobsService,
  createExtractionJobsServiceWithRoots,
  extractionJobsService as defaultJobsService,
} from "./extraction-jobs.service";
import {
  createExtractionsService,
  createExtractionsServiceWithRoots,
  extractionsService as defaultExtractionsService,
} from "./extractions.service";
import {
  createTransportApplyService,
  transportApplyService as defaultTransportApplyService,
} from "./transport-apply.service";
import {
  createDiagnosticsService,
  diagnosticsService as defaultDiagnosticsService,
} from "./diagnostics/diagnostics.service";
import {
  createManualMappingService,
  manualMappingService as defaultManualMappingService,
} from "./manual-mapping.service";
import { env } from "../../config";

function parseReviewDraft(body: unknown, extractionKind: string) {
  if (
    extractionKind === "packing_list" ||
    extractionKind === "customs_product_list"
  ) {
    return parseOrThrow(updatePackingListDraftSchema.safeParse(body));
  }
  if (
    extractionKind === "bill_of_lading" ||
    extractionKind === "air_waybill" ||
    extractionKind === "transport_document"
  ) {
    return parseOrThrow(updateTransportDraftSchema.safeParse(body));
  }
  return parseOrThrow(updateExtractionDraftSchema.safeParse(body));
}

export function createExtractionRoutes(
  service: ReturnType<typeof createExtractionsService> = defaultExtractionsService,
  jobsService: ReturnType<
    typeof createExtractionJobsService
  > = defaultJobsService,
  transportApply: ReturnType<
    typeof createTransportApplyService
  > = defaultTransportApplyService,
  diagnostics: ReturnType<
    typeof createDiagnosticsService
  > = defaultDiagnosticsService,
  manualMapping: ReturnType<
    typeof createManualMappingService
  > = defaultManualMappingService,
) {
  const routes = new Hono();

  routes.get("/ai-extraction/settings", async (context) => {
    const result = await jobsService.getSettings();
    return context.json(result);
  });

  routes.get("/documents/:documentId/transport-comparison", async (context) => {
    const result = await transportApply.getComparison(
      context.req.param("documentId"),
    );
    return context.json(result);
  });

  routes.post(
    "/documents/:documentId/transport-apply",
    async (context) => {
      const body = parseOrThrow(
        applyTransportFieldsSchema.safeParse(await context.req.json()),
      );
      const result = await transportApply.applyFields(
        context.req.param("documentId"),
        body,
      );
      return context.json(result);
    },
  );

  routes.post("/documents/:documentId/scan-ai", async (context) => {
    let payload: unknown = {};
    const contentType = context.req.header("content-type") ?? "";
    if (contentType.includes("application/json")) {
      payload = await context.req.json().catch(() => ({}));
    }
    const body = parseOrThrow(startAiScanSchema.safeParse(payload ?? {}));
    const result = await jobsService.startScan(
      context.req.param("documentId"),
      body,
    );
    return context.json(result, 202);
  });

  routes.get("/documents/:documentId/scan-ai", async (context) => {
    const result = await jobsService.getLatestForDocument(
      context.req.param("documentId"),
    );
    return context.json(result);
  });

  routes.post("/documents/:documentId/browser-ocr", async (context) => {
    const body = parseOrThrow(
      submitBrowserOcrSchema.safeParse(await context.req.json()),
    );
    const result = await jobsService.submitBrowserOcrResult(
      context.req.param("documentId"),
      body,
    );
    return context.json(result, 200);
  });

  routes.post("/documents/:documentId/browser-ocr/cancel", async (context) => {
    let payload: unknown = {};
    const contentType = context.req.header("content-type") ?? "";
    if (contentType.includes("application/json")) {
      payload = await context.req.json().catch(() => ({}));
    }
    const body = parseOrThrow(cancelBrowserOcrSchema.safeParse(payload ?? {}));
    const result = await jobsService.cancelBrowserOcrJob(
      context.req.param("documentId"),
      body,
    );
    return context.json(result, 200);
  });

  routes.get("/extraction-jobs/:jobId", async (context) => {
    const result = await jobsService.getJob(context.req.param("jobId"));
    return context.json(result);
  });

  routes.post("/documents/:documentId/extract", async (context) => {
    const result = await service.extractFromDocument(
      context.req.param("documentId"),
    );
    return context.json(result, 201);
  });

  routes.get("/documents/:documentId/extraction", async (context) => {
    const result = await service.getLatestForDocument(
      context.req.param("documentId"),
    );
    return context.json(result);
  });

  routes.get("/documents/:documentId/review", async (context) => {
    const result = await service.getLatestForDocument(
      context.req.param("documentId"),
    );
    return context.json(result);
  });

  routes.patch("/documents/:documentId/review", async (context) => {
    const latest = await service.getLatestForDocument(
      context.req.param("documentId"),
    );
    const body = parseReviewDraft(
      await context.req.json(),
      latest.data.extractionKind,
    );
    const result = await service.updateDraft(latest.data.id, body);
    return context.json(result);
  });

  routes.post("/documents/:documentId/review/approve", async (context) => {
    const latest = await service.getLatestForDocument(
      context.req.param("documentId"),
    );
    let payload: unknown = {};
    const contentType = context.req.header("content-type") ?? "";
    if (contentType.includes("application/json")) {
      payload = await context.req.json();
    }
    const body = parseOrThrow(importExtractionSchema.safeParse(payload ?? {}));
    const result = await service.importApproved(latest.data.id, body);
    return context.json(result);
  });

  routes.post("/documents/:documentId/review/reject", async (context) => {
    const latest = await service.getLatestForDocument(
      context.req.param("documentId"),
    );
    let payload: unknown = {};
    const contentType = context.req.header("content-type") ?? "";
    if (contentType.includes("application/json")) {
      payload = await context.req.json();
    }
    const body = parseOrThrow(rejectExtractionSchema.safeParse(payload ?? {}));
    const result = await service.reject(latest.data.id, body);
    return context.json(result);
  });

  routes.get("/documents/:documentId/extractions", async (context) => {
    const result = await service.listForDocument(
      context.req.param("documentId"),
    );
    return context.json(result);
  });

  routes.get("/extractions/:id", async (context) => {
    const result = await service.getById(context.req.param("id"));
    return context.json(result);
  });

  routes.get("/extractions/:id/diagnostics", async (context) => {
    if (!env.extractionDiagnostics) {
      return context.json(
        {
          error:
            "Extraction diagnostics are disabled. Set EXTRACTION_DIAGNOSTICS=true for local development.",
        },
        404,
      );
    }
    const result = await diagnostics.getExtractionDiagnostics(
      context.req.param("id"),
    );
    return context.json(result);
  });

  routes.post("/extractions/:id/recover-field", async (context) => {
    const body = (await context.req.json().catch(() => ({}))) as {
      fieldPath?: string;
    };
    if (!body.fieldPath || typeof body.fieldPath !== "string") {
      return context.json({ error: "fieldPath is required" }, 400);
    }
    const result = await diagnostics.recoverField(
      context.req.param("id"),
      body.fieldPath,
    );
    return context.json(result);
  });

  routes.post("/documents/:documentId/review/recover-field", async (context) => {
    const latest = await service.getLatestForDocument(
      context.req.param("documentId"),
    );
    const body = (await context.req.json().catch(() => ({}))) as {
      fieldPath?: string;
    };
    if (!body.fieldPath || typeof body.fieldPath !== "string") {
      return context.json({ error: "fieldPath is required" }, 400);
    }
    const result = await diagnostics.recoverField(
      latest.data.id,
      body.fieldPath,
    );
    return context.json(result);
  });

  routes.get("/documents/:documentId/ocr-segments", async (context) => {
    const extractionId = context.req.query("extractionId") ?? undefined;
    const result = await manualMapping.listOcrSegments(
      context.req.param("documentId"),
      extractionId,
    );
    return context.json(result);
  });

  routes.post("/extractions/:id/manual-mapping", async (context) => {
    const result = await manualMapping.assignMapping(
      context.req.param("id"),
      await context.req.json(),
    );
    return context.json(result, 201);
  });

  routes.delete("/extractions/:id/manual-mapping/:mappingId", async (context) => {
    const result = await manualMapping.revertMapping(
      context.req.param("id"),
      context.req.param("mappingId"),
    );
    return context.json(result);
  });

  routes.post("/extractions/:id/region-ocr", async (context) => {
    const result = await manualMapping.ocrRegion(
      context.req.param("id"),
      await context.req.json(),
    );
    return context.json(result);
  });

  routes.post(
    "/documents/:documentId/review/manual-mapping",
    async (context) => {
      const latest = await service.getLatestForDocument(
        context.req.param("documentId"),
      );
      const result = await manualMapping.assignMapping(
        latest.data.id,
        await context.req.json(),
      );
      return context.json(result, 201);
    },
  );

  routes.post("/documents/:documentId/review/region-ocr", async (context) => {
    const latest = await service.getLatestForDocument(
      context.req.param("documentId"),
    );
    const result = await manualMapping.ocrRegion(
      latest.data.id,
      await context.req.json(),
    );
    return context.json(result);
  });

  routes.patch("/extractions/:id", async (context) => {
    const current = await service.getById(context.req.param("id"));
    const body = parseReviewDraft(
      await context.req.json(),
      current.data.extractionKind,
    );
    const result = await service.updateDraft(context.req.param("id"), body);
    return context.json(result);
  });

  routes.post("/extractions/:id/import", async (context) => {
    let payload: unknown = {};
    const contentType = context.req.header("content-type") ?? "";
    if (contentType.includes("application/json")) {
      payload = await context.req.json();
    }
    const body = parseOrThrow(importExtractionSchema.safeParse(payload ?? {}));
    const result = await service.importApproved(context.req.param("id"), body);
    return context.json(result);
  });

  routes.post("/extractions/:id/reject", async (context) => {
    let payload: unknown = {};
    const contentType = context.req.header("content-type") ?? "";
    if (contentType.includes("application/json")) {
      payload = await context.req.json();
    }
    const body = parseOrThrow(rejectExtractionSchema.safeParse(payload ?? {}));
    const result = await service.reject(context.req.param("id"), body);
    return context.json(result);
  });

  return routes;
}

export const extractionRoutes = createExtractionRoutes();

export function createExtractionRoutesWithDb(
  database: Database,
  documentsRoot?: string,
) {
  if (documentsRoot) {
    return createExtractionRoutes(
      createExtractionsServiceWithRoots({
        database,
        documentsRoot,
      }),
      createExtractionJobsServiceWithRoots({
        database,
        documentsRoot,
        processInline: process.env.NODE_ENV === "test",
      }),
      createTransportApplyService({ database }),
      createDiagnosticsService(database),
      createManualMappingService(database),
    );
  }

  return createExtractionRoutes(
    createExtractionsService({ database }),
    createExtractionJobsService({
      database,
      processInline: process.env.NODE_ENV === "test",
    }),
    createTransportApplyService({ database }),
    createDiagnosticsService(database),
    createManualMappingService(database),
  );
}
