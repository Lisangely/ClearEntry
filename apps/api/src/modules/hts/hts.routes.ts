import {
  bulkHtsRecommendationsSchema,
  confirmHtsRecommendationSchema,
  createHtsReviewSchema,
  createVerifiedClassificationSchema,
  hybridSemanticSearchSchema,
  htsSearchQuerySchema,
  importCbpRulingSchema,
  importHtsReferenceSchema,
  productClassificationAttributesSchema,
  requestHtsRecommendationsSchema,
  saveVerifiedFromConfirmationSchema,
  searchCbpRulingsSchema,
  CLIENT_HTS_REFERENCE_DISCLAIMER,
  confirmProductWebResearchSchema,
  importClientHtsReferencesSchema,
  rejectProductWebResearchSchema,
  requestProductWebResearchSchema,
  searchVerifiedClassificationsSchema,
  submitClarificationAnswersSchema,
  updateHtsReviewSchema,
  updateProductClassificationProfileSchema,
  htsAssignedValidationDecisionInputSchema,
} from "@clearentry/shared";
import { Hono } from "hono";
import type { Database } from "../../database/client";
import { parseOrThrow } from "../../lib/parse";
import {
  createHtsRecommendationService,
  htsRecommendationService as defaultRecommendationService,
} from "./hts-recommendation.service";
import { createHtsService, htsService as defaultHtsService } from "./hts.service";
import {
  createCbpRulingsService,
  cbpRulingsService as defaultCbpRulingsService,
} from "./cbp-rulings.service";
import {
  createClassificationProfileService,
  classificationProfileService as defaultProfileService,
} from "./classification-profile.service";
import {
  createHtsLegalNotesService,
  htsLegalNotesService as defaultLegalNotesService,
} from "./hts-legal-notes.service";
import {
  createClarificationQuestionsService,
  clarificationQuestionsService as defaultClarificationService,
} from "./clarification-questions.service";
import {
  createVerifiedClassificationsService,
  verifiedClassificationsService as defaultVerifiedService,
} from "./verified-classifications.service";
import {
  createHybridSemanticSearchService,
  hybridSemanticSearchService as defaultHybridService,
} from "./hybrid-semantic-search.service";
import {
  createProductWebResearchService,
  productWebResearchService as defaultWebResearchService,
} from "./product-web-research.service";
import {
  createHtsAssignedValidationService,
  htsAssignedValidationService as defaultAssignedValidationService,
} from "./hts-assigned-validation.service";
import {
  createHtsAutoApprovalService,
  htsAutoApprovalService as defaultAutoApprovalService,
} from "./hts-auto-approval.service";
import {
  createClientHtsReferencesService,
  clientHtsReferencesService as defaultClientHtsReferencesService,
} from "./client-hts-references.service";

function readOptionalFormString(value: unknown) {
  if (value == null) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
}

async function handleImport(
  context: {
    req: {
      parseBody: () => Promise<Record<string, unknown>>;
    };
  },
  service: ReturnType<typeof createHtsService>,
) {
  const body = await context.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) {
    return Response.json(
      {
        error:
          "Multipart field 'file' with an official USITC HTS JSON or CSV is required",
      },
      { status: 400 },
    );
  }

  const metadata = {
    editionLabel: String(body.editionLabel ?? ""),
    revisionNumber: readOptionalFormString(body.revisionNumber),
    publicationDate: readOptionalFormString(body.publicationDate),
    source: String(body.source ?? "USITC Harmonized Tariff Schedule"),
    sourceUrl: readOptionalFormString(body.sourceUrl),
    sourceFilename:
      readOptionalFormString(body.sourceFilename) ?? file.name ?? null,
    effectiveFrom: readOptionalFormString(body.effectiveFrom),
    effectiveTo: readOptionalFormString(body.effectiveTo),
    activateOnImport:
      body.activateOnImport == null
        ? undefined
        : String(body.activateOnImport),
    confirmPartialImport:
      body.confirmPartialImport == null
        ? undefined
        : String(body.confirmPartialImport),
    importToken: String(body.importToken ?? ""),
  };
  const parsed = parseOrThrow(importHtsReferenceSchema.safeParse(metadata));
  const buffer = Buffer.from(await file.arrayBuffer());
  const result = await service.importReference(parsed, buffer, file.name);
  return Response.json(result, { status: 201 });
}

export function createHtsRoutes(
  service: ReturnType<typeof createHtsService> = defaultHtsService,
  recommendationService: ReturnType<
    typeof createHtsRecommendationService
  > = defaultRecommendationService,
  rulingsService: ReturnType<
    typeof createCbpRulingsService
  > = defaultCbpRulingsService,
  profileService: ReturnType<
    typeof createClassificationProfileService
  > = defaultProfileService,
  legalNotesService: ReturnType<
    typeof createHtsLegalNotesService
  > = defaultLegalNotesService,
  clarificationService: ReturnType<
    typeof createClarificationQuestionsService
  > = defaultClarificationService,
  verifiedService: ReturnType<
    typeof createVerifiedClassificationsService
  > = defaultVerifiedService,
  hybridService: ReturnType<
    typeof createHybridSemanticSearchService
  > = defaultHybridService,
  webResearchService: ReturnType<
    typeof createProductWebResearchService
  > = defaultWebResearchService,
  assignedValidationService: ReturnType<
    typeof createHtsAssignedValidationService
  > = defaultAssignedValidationService,
  autoApprovalService: ReturnType<
    typeof createHtsAutoApprovalService
  > = defaultAutoApprovalService,
  clientHtsService: ReturnType<
    typeof createClientHtsReferencesService
  > = defaultClientHtsReferencesService,
) {
  const routes = new Hono();

  routes.post(
    "/products/:productId/hts-assigned-validation",
    async (context) => {
      const result = await assignedValidationService.validateProduct(
        context.req.param("productId"),
      );
      return context.json({ data: result }, 201);
    },
  );

  routes.get(
    "/products/:productId/hts-assigned-validation",
    async (context) => {
      const refresh = context.req.query("refresh") === "true";
      const result = refresh
        ? {
            data: await assignedValidationService.validateProduct(
              context.req.param("productId"),
            ),
          }
        : await assignedValidationService.validateOrGet(
            context.req.param("productId"),
          );
      return context.json(result);
    },
  );

  routes.post(
    "/products/:productId/hts-assigned-validation/decision",
    async (context) => {
      const body = parseOrThrow(
        htsAssignedValidationDecisionInputSchema.safeParse(
          await context.req.json(),
        ),
      );
      const result = await assignedValidationService.recordDecision(
        context.req.param("productId"),
        body,
      );
      return context.json(result);
    },
  );

  routes.post(
    "/shipments/:shipmentId/hts-assigned-validation/bulk",
    async (context) => {
      const result = await assignedValidationService.validateShipment(
        context.req.param("shipmentId"),
      );
      return context.json(result, 201);
    },
  );

  routes.get(
    "/shipments/:shipmentId/hts-assigned-validation",
    async (context) => {
      const result = await assignedValidationService.listForShipment(
        context.req.param("shipmentId"),
      );
      return context.json(result);
    },
  );

  routes.get("/cbp-rulings/automation-status", async () => {
    return Response.json(rulingsService.getAutomationStatus());
  });

  routes.get("/cbp-rulings/search", async (context) => {
    const query = parseOrThrow(
      searchCbpRulingsSchema.safeParse(context.req.query()),
    );
    const result = await rulingsService.search(query);
    return context.json(result);
  });

  routes.post("/cbp-rulings/import", async (context) => {
    const body = parseOrThrow(
      importCbpRulingSchema.safeParse(await context.req.json()),
    );
    const result = await rulingsService.importManual(body);
    return context.json(result, 201);
  });

  routes.get("/cbp-rulings/:id", async (context) => {
    const result = await rulingsService.getById(context.req.param("id"));
    return context.json(result);
  });

  routes.get("/products/:productId/classification-profile", async (context) => {
    const result = await profileService.getProfile(
      context.req.param("productId"),
    );
    return context.json(result);
  });

  routes.patch(
    "/products/:productId/classification-profile",
    async (context) => {
      const body = parseOrThrow(
        updateProductClassificationProfileSchema.safeParse(
          await context.req.json(),
        ),
      );
      const result = await profileService.updateProfile(
        context.req.param("productId"),
        body,
      );
      return context.json(result);
    },
  );

  routes.get("/products/:productId/classification-evidence", async (context) => {
    const result = await profileService.listEvidence(
      context.req.param("productId"),
    );
    return context.json(result);
  });

  routes.get("/hts/:code/legal-context", async (context) => {
    const editionId = context.req.query("editionId") || undefined;
    const result = await legalNotesService.getLegalContext(
      context.req.param("code"),
      editionId,
    );
    return context.json(result);
  });

  // Advanced recommendations reuse the same engine with evidence/CROSS layers.
  routes.post(
    "/products/:productId/hts-recommendations/advanced",
    async (context) => {
      const body = parseOrThrow(
        requestHtsRecommendationsSchema.safeParse(
          (await context.req.json().catch(() => ({}))) ?? {},
        ),
      );
      const result = await recommendationService.recommendForProduct(
        context.req.param("productId"),
        body,
      );
      return context.json(result, 201);
    },
  );

  routes.get("/products/:productId/hts-auto-approval", async (context) => {
    const result = await autoApprovalService.getForProduct(
      context.req.param("productId"),
    );
    return context.json(result);
  });

  routes.get("/shipments/:shipmentId/hts-auto-approvals", async (context) => {
    const result = await autoApprovalService.listForShipment(
      context.req.param("shipmentId"),
    );
    return context.json(result);
  });

  routes.post(
    "/shipments/:shipmentId/hts-auto-approvals/prepare",
    async (context) => {
      const shipmentId = context.req.param("shipmentId");
      // Always return persisted statuses first. Classification / stale-rule
      // refresh must not block the Products table.
      const result = await autoApprovalService.listForShipment(shipmentId);
      void import("./hts-import-classification")
        .then(({ classifyShipmentProducts }) =>
          classifyShipmentProducts(shipmentId),
        )
        .catch(() => undefined);
      return context.json(result);
    },
  );

  routes.get("/hts-auto-approvals/backfill-preview", async (context) => {
    const { previewHtsClassificationBackfill } = await import(
      "./hts-import-classification"
    );
    const preview = await previewHtsClassificationBackfill();
    return context.json({ data: preview });
  });

  routes.post("/hts-auto-approvals/backfill", async (context) => {
    const body = (await context.req.json().catch(() => ({}))) as {
      confirm?: boolean;
    };
    if (body.confirm !== true) {
      return context.json(
        {
          error:
            "Backfill requires confirm: true. Preview the affected product count first.",
        },
        400,
      );
    }
    const { runHtsClassificationBackfill } = await import(
      "./hts-import-classification"
    );
    const preview = await runHtsClassificationBackfill();
    return context.json({ data: preview });
  });

  routes.get("/hts-auto-approvals/reconciliation-preview", async (context) => {
    const { previewHtsAutoApprovalReconciliation } = await import(
      "./hts-auto-approval-reconciliation"
    );
    const preview = await previewHtsAutoApprovalReconciliation();
    return context.json({ data: preview });
  });

  routes.post("/hts-auto-approvals/reconciliation", async (context) => {
    const body = (await context.req.json().catch(() => ({}))) as {
      confirm?: boolean;
      productIds?: string[];
      limit?: number;
      offset?: number;
    };
    if (body.confirm !== true) {
      return context.json(
        {
          error:
            "Reconciliation requires confirm: true after reviewing reconciliation-preview.",
        },
        400,
      );
    }
    const { applyHtsAutoApprovalReconciliation } = await import(
      "./hts-auto-approval-reconciliation"
    );
    const result = await applyHtsAutoApprovalReconciliation({
      confirm: true,
      productIds: body.productIds,
      limit: body.limit,
      offset: body.offset,
    });
    return context.json({ data: result });
  });

  routes.post(
    "/products/:productId/hts-auto-approval/reopen",
    async (context) => {
      const result = await autoApprovalService.reopen(
        context.req.param("productId"),
      );
      return context.json(result);
    },
  );

  routes.post(
    "/products/:productId/hts-auto-approval/override",
    async (context) => {
      const body = (await context.req.json().catch(() => ({}))) as {
        reason?: string;
      };
      const result = await autoApprovalService.override(
        context.req.param("productId"),
        body.reason ?? null,
      );
      return context.json(result);
    },
  );

  routes.post(
    "/products/:productId/hts-auto-approval/reprocess",
    async (context) => {
      const result = await autoApprovalService.evaluateProduct(
        context.req.param("productId"),
        { requireCompletedRecommendation: true },
      );
      return context.json({ data: result });
    },
  );

  routes.get("/hts/editions", async (context) => {
    const result = await service.listEditions();
    return context.json(result);
  });

  routes.post("/hts/editions/:id/activate", async (context) => {
    const result = await service.activateEdition(context.req.param("id"));
    return context.json(result);
  });

  routes.get("/hts/search", async (context) => {
    const query = parseOrThrow(
      htsSearchQuerySchema.safeParse(context.req.query()),
    );
    const result = await service.search(query);
    return context.json(result);
  });

  routes.get("/hts/:code", async (context) => {
    const editionId = context.req.query("editionId") || undefined;
    const result = await service.getByCode(
      context.req.param("code"),
      editionId,
    );
    return context.json(result);
  });

  routes.post("/hts/import", async (context) => handleImport(context, service));
  routes.post("/hts/editions/import", async (context) =>
    handleImport(context, service),
  );

  routes.get("/products/:productId/hts-review", async (context) => {
    const result = await service.getProductReview(
      context.req.param("productId"),
    );
    return context.json(result);
  });

  routes.post("/products/:productId/hts-review", async (context) => {
    const body = parseOrThrow(
      createHtsReviewSchema.safeParse(await context.req.json()),
    );
    const result = await service.createProductReview(
      context.req.param("productId"),
      body,
    );
    return context.json(result, 201);
  });

  routes.patch("/hts-reviews/:id", async (context) => {
    const body = parseOrThrow(
      updateHtsReviewSchema.safeParse(await context.req.json()),
    );
    const result = await service.updateReview(context.req.param("id"), body);
    return context.json(result);
  });

  routes.get("/shipments/:shipmentId/hts-summary", async (context) => {
    const result = await service.getShipmentSummary(
      context.req.param("shipmentId"),
    );
    return context.json(result);
  });

  routes.get(
    "/products/:productId/web-research/availability",
    async (context) => {
      const data = await webResearchService.availability();
      return context.json({ data });
    },
  );

  routes.get(
    "/products/:productId/web-research/auto-status",
    async (context) => {
      const productId = context.req.param("productId");
      const run = await webResearchService.getLatestAutoRun(productId);
      const availability = await webResearchService.availability();
      const provisional =
        await webResearchService.getLatestProvisionalProfile(productId);
      const confirmed =
        await webResearchService.getLatestConfirmedProfile(productId);
      return context.json({
        data: run,
        meta: {
          availability,
          provisionalProfile: provisional,
          confirmedProfile: confirmed,
        },
      });
    },
  );

  routes.get(
    "/products/:productId/web-research/enriched-profile",
    async (context) => {
      const productId = context.req.param("productId");
      const profile =
        await webResearchService.getLatestConfirmedProfile(productId);
      return context.json({ data: profile });
    },
  );

  routes.post("/products/:productId/web-research", async (context) => {
    const body = parseOrThrow(
      requestProductWebResearchSchema.safeParse(
        (await context.req.json().catch(() => ({}))) ?? {},
      ),
    );
    // Manual Research Product Online remains an explicit retry/refresh option.
    const result = await webResearchService.researchProduct(
      context.req.param("productId"),
      body,
    );
    return context.json(result, result.data.status === "unavailable" ? 200 : 201);
  });

  routes.post(
    "/products/:productId/web-research/confirm",
    async (context) => {
      const productId = context.req.param("productId");
      const body = parseOrThrow(
        confirmProductWebResearchSchema.safeParse(await context.req.json()),
      );
      const confirmed = await webResearchService.confirmResearch(
        productId,
        body,
      );
      if (confirmed.data.shouldRerunRecommendations) {
        const rerun = await recommendationService.recommendForProduct(
          productId,
          { limit: body.limit ?? 15 },
        );
        return context.json(
          {
            data: {
              ...confirmed.data,
              recommendation: rerun.data,
            },
            meta: rerun.meta,
          },
          201,
        );
      }
      return context.json(confirmed, 201);
    },
  );

  routes.post(
    "/products/:productId/web-research/reject",
    async (context) => {
      const body = parseOrThrow(
        rejectProductWebResearchSchema.safeParse(await context.req.json()),
      );
      const result = await webResearchService.rejectResearch(
        context.req.param("productId"),
        body,
      );
      return context.json(result, 201);
    },
  );

  routes.post("/products/:productId/hts-recommendations", async (context) => {
    const body = parseOrThrow(
      requestHtsRecommendationsSchema.safeParse(
        (await context.req.json().catch(() => ({}))) ?? {},
      ),
    );
    const result = await recommendationService.recommendForProduct(
      context.req.param("productId"),
      body,
    );
    return context.json(result, 201);
  });

  routes.get("/products/:productId/hts-recommendations", async (context) => {
    const result = await recommendationService.listForProduct(
      context.req.param("productId"),
    );
    return context.json(result);
  });

  routes.get("/hts-recommendations/:id", async (context) => {
    const result = await recommendationService.getRun(context.req.param("id"));
    return context.json(result);
  });

  routes.post(
    "/shipments/:shipmentId/hts-recommendations/bulk",
    async (context) => {
      const body = parseOrThrow(
        bulkHtsRecommendationsSchema.safeParse(
          (await context.req.json().catch(() => ({}))) ?? {},
        ),
      );
      const result = await recommendationService.bulkForShipment(
        context.req.param("shipmentId"),
        body,
      );
      return context.json(result, 201);
    },
  );

  routes.post(
    "/products/:productId/hts-classification/confirm",
    async (context) => {
      const body = parseOrThrow(
        confirmHtsRecommendationSchema.safeParse(await context.req.json()),
      );
      const result = await recommendationService.confirmCandidate(
        context.req.param("productId"),
        body,
      );
      return context.json(result, 201);
    },
  );

  routes.put(
    "/products/:productId/classification-attributes",
    async (context) => {
      const body = parseOrThrow(
        productClassificationAttributesSchema.safeParse(await context.req.json()),
      );
      const result = await recommendationService.updateProductAttributes(
        context.req.param("productId"),
        body,
      );
      return context.json(result);
    },
  );

  routes.get(
    "/products/:productId/clarification-questions",
    async (context) => {
      const result = await clarificationService.listForProduct(
        context.req.param("productId"),
      );
      return context.json(result);
    },
  );

  routes.post(
    "/products/:productId/clarification-answers",
    async (context) => {
      const productId = context.req.param("productId");
      const body = parseOrThrow(
        submitClarificationAnswersSchema.safeParse(await context.req.json()),
      );
      const answered = await clarificationService.submitAnswers(
        productId,
        body,
      );
      if (answered.data.rerunRecommendations) {
        const rerun = await recommendationService.recommendForProduct(
          productId,
          {
            description: body.description,
            limit: body.limit,
          },
        );
        return context.json(
          {
            data: {
              ...answered.data,
              recommendation: rerun.data,
            },
            meta: rerun.meta,
          },
          201,
        );
      }
      return context.json(answered, 201);
    },
  );

  routes.get("/verified-classifications", async (context) => {
    const query = parseOrThrow(
      searchVerifiedClassificationsSchema.safeParse(context.req.query()),
    );
    const result = await verifiedService.search(query);
    return context.json(result);
  });

  routes.get("/verified-classifications/:id", async (context) => {
    const result = await verifiedService.getById(context.req.param("id"));
    return context.json(result);
  });

  routes.post("/verified-classifications", async (context) => {
    const body = parseOrThrow(
      createVerifiedClassificationSchema.safeParse(await context.req.json()),
    );
    const result = await verifiedService.createFromApproved(body);
    return context.json(result, 201);
  });

  routes.post(
    "/products/:productId/verified-classifications",
    async (context) => {
      const body = parseOrThrow(
        saveVerifiedFromConfirmationSchema.safeParse(await context.req.json()),
      );
      const result = await verifiedService.createFromProductConfirmation({
        productId: context.req.param("productId"),
        selectedHtsCode: body.selectedHtsCode,
        recommendationRunId: body.recommendationRunId,
        reviewerIdentifier: body.reviewerIdentifier,
        explanation: body.explanation,
        importToken: body.importToken,
      });
      return context.json(result, 201);
    },
  );

  routes.get(
    "/products/:productId/verified-classification-matches",
    async (context) => {
      const productId = context.req.param("productId");
      const profile = await profileService.getProfile(productId);
      const attrs = (profile.data.profile ?? {}) as Record<string, unknown>;
      // companyId is resolved inside createFromProductConfirmation-style loaders;
      // match using description from profile + optional SKU query params.
      const companyId = context.req.query("companyId");
      if (!companyId) {
        return context.json({
          data: [],
          meta: {
            productId,
            note: "Pass companyId query param to score verified library matches.",
          },
        });
      }
      const result = await verifiedService.matchForProduct({
        companyId,
        description: profile.data.originalDescription,
        sku:
          typeof attrs.sku === "string"
            ? attrs.sku
            : context.req.query("sku") ?? null,
        material:
          typeof attrs.material === "string" ? attrs.material : null,
        primaryFunction:
          typeof attrs.primaryFunction === "string"
            ? attrs.primaryFunction
            : null,
        limit: 8,
      });
      return context.json(result);
    },
  );

  routes.post("/hts/semantic-search", async (context) => {
    const body = parseOrThrow(
      hybridSemanticSearchSchema.safeParse(await context.req.json()),
    );
    const result = await hybridService.search(body);
    return context.json(result);
  });

  routes.post("/hts/editions/:id/rebuild-semantic-index", async (context) => {
    const result = await hybridService.rebuildEditionIndex(
      context.req.param("id"),
    );
    return context.json(result, 201);
  });

  routes.post(
    "/hts/editions/:id/mark-verified-for-review",
    async (context) => {
      const result = await verifiedService.markEditionReviewRequired(
        context.req.param("id"),
      );
      return context.json(result);
    },
  );

  routes.get("/client-hts-references", async (context) => {
    const companyId = context.req.query("companyId");
    if (!companyId?.trim()) {
      return context.json(
        { error: "companyId query parameter is required" },
        400,
      );
    }
    const data = await clientHtsService.listForCompany(companyId.trim());
    return context.json({
      data,
      meta: { disclaimer: CLIENT_HTS_REFERENCE_DISCLAIMER },
    });
  });

  routes.get("/client-hts-references/map-company", async (context) => {
    const clientKey = (context.req.query("clientKey") ?? "db_imports") as
      | "db_imports"
      | "jt_computers"
      | "generic";
    const query = context.req.query("query") ?? undefined;
    const mapping = await clientHtsService.mapClientCompany(clientKey, query);
    return context.json({ data: mapping });
  });

  routes.post("/client-hts-references/preview", async (context) => {
    const body = await context.req.parseBody();
    const file = body.file;
    if (!(file instanceof File)) {
      return context.json(
        { error: "Multipart field 'file' with a client workbook is required" },
        400,
      );
    }
    const clientKeyRaw = String(body.clientKey ?? "db_imports");
    const clientKey =
      clientKeyRaw === "jt_computers" || clientKeyRaw === "generic"
        ? clientKeyRaw
        : "db_imports";
    const companyId = readOptionalFormString(body.companyId);
    const sourceLabel = readOptionalFormString(body.sourceLabel);
    const apply = String(body.apply ?? "false") === "true";
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await clientHtsService.previewAndOptionallyImport({
      buffer,
      clientKey,
      companyId,
      sourceLabel,
      apply: false,
    });
    return context.json({
      data: {
        mapping: result.mapping,
        summary: result.preview.summary,
        acceptedSample: result.preview.acceptedRows.slice(0, 25),
        excludedSample: result.preview.excluded.slice(0, 15),
        duplicateSample: result.preview.duplicates.slice(0, 15),
        flaggedSample: result.preview.flagged.slice(0, 15),
        applyRequested: apply,
        applied: false,
        blockedReason: apply
          ? "Preview endpoint never applies imports. Use POST /api/client-hts-references/import."
          : null,
        disclaimer: CLIENT_HTS_REFERENCE_DISCLAIMER,
      },
    });
  });

  routes.post("/client-hts-references/import", async (context) => {
    const contentType = context.req.header("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const body = parseOrThrow(
        importClientHtsReferencesSchema.safeParse(await context.req.json()),
      );
      const result = await clientHtsService.importReferences(body);
      return context.json(
        {
          data: result,
          meta: { disclaimer: CLIENT_HTS_REFERENCE_DISCLAIMER },
        },
        201,
      );
    }

    const body = await context.req.parseBody();
    const file = body.file;
    if (!(file instanceof File)) {
      return context.json(
        {
          error:
            "Multipart field 'file' or JSON rows payload is required for client HTS reference import",
        },
        400,
      );
    }
    const clientKeyRaw = String(body.clientKey ?? "db_imports");
    const clientKey =
      clientKeyRaw === "jt_computers" || clientKeyRaw === "generic"
        ? clientKeyRaw
        : "db_imports";
    const companyId = readOptionalFormString(body.companyId);
    const sourceLabel = readOptionalFormString(body.sourceLabel);
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await clientHtsService.previewAndOptionallyImport({
      buffer,
      clientKey,
      companyId,
      sourceLabel,
      apply: true,
    });
    if (!result.applied) {
      return context.json(
        {
          error: result.blockedReason ?? "Import was blocked",
          data: {
            mapping: result.mapping,
            summary: result.preview.summary,
            disclaimer: CLIENT_HTS_REFERENCE_DISCLAIMER,
          },
        },
        409,
      );
    }
    return context.json(
      {
        data: {
          mapping: result.mapping,
          summary: result.preview.summary,
          importResult: result.importResult,
          disclaimer: CLIENT_HTS_REFERENCE_DISCLAIMER,
        },
      },
      201,
    );
  });

  return routes;
}

export const htsRoutes = createHtsRoutes();

export function createHtsRoutesWithDb(database: Database) {
  return createHtsRoutes(
    createHtsService({ database }),
    createHtsRecommendationService({ database }),
    createCbpRulingsService({ database }),
    createClassificationProfileService({ database }),
    createHtsLegalNotesService({ database }),
    createClarificationQuestionsService({ database }),
    createVerifiedClassificationsService({ database }),
    createHybridSemanticSearchService({ database }),
    createProductWebResearchService({ database }),
    createHtsAssignedValidationService({ database }),
    createHtsAutoApprovalService({ database }),
    createClientHtsReferencesService({ database }),
  );
}
