import type {
  HtsAutoApprovalHistoryRecord,
  HtsAutoApprovalRecord,
  BulkHtsRecommendationsInput,
  ClarificationQuestion,
  ConfirmHtsRecommendationInput,
  ConfirmProductWebResearchInput,
  CreateHtsReviewInput,
  CreateVerifiedClassificationInput,
  HtsAssignedValidationBulkSummary,
  HtsAssignedValidationDecisionInput,
  HtsAssignedValidationResult,
  HtsCodeResponse,
  HtsEditionListResponse,
  HtsImportResponse,
  HtsProductReviewResponse,
  HtsRecommendationRun,
  HtsReviewResponse,
  HtsSearchResponse,
  HtsShipmentSummaryResponse,
  ProductClassificationAttributes,
  ProductEnrichedProfile,
  ProductWebResearchAutoRun,
  ProductWebResearchAvailability,
  ProductWebResearchResult,
  RejectProductWebResearchInput,
  RequestHtsRecommendationsInput,
  RequestProductWebResearchInput,
  SearchVerifiedClassificationsInput,
  SubmitClarificationAnswersInput,
  UpdateHtsReviewInput,
  VerifiedMatchLabel,
} from "@clearentry/shared";
import { apiRequest, authorizedFetch } from "@/services/api";

export async function listHtsEditions() {
  const response = await apiRequest<HtsEditionListResponse>("/api/hts/editions");
  return response.data;
}

export async function activateHtsEdition(editionId: string) {
  const response = await apiRequest<{ data: HtsEditionListResponse["data"][number] }>(
    `/api/hts/editions/${editionId}/activate`,
    { method: "POST" },
  );
  return response.data;
}

export async function getHtsCode(code: string, editionId?: string) {
  const query = new URLSearchParams();
  if (editionId) query.set("editionId", editionId);
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return apiRequest<HtsCodeResponse>(
    `/api/hts/${encodeURIComponent(code)}${suffix}`,
  );
}

export async function searchHtsCodes(params: {
  q?: string;
  code?: string;
  description?: string;
  heading?: string;
  limit?: number;
}) {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.code) query.set("code", params.code);
  if (params.description) query.set("description", params.description);
  if (params.heading) query.set("heading", params.heading);
  if (params.limit) query.set("limit", String(params.limit));
  const response = await apiRequest<HtsSearchResponse>(
    `/api/hts/search?${query.toString()}`,
  );
  return response;
}

export async function getProductHtsReview(productId: string) {
  const response = await apiRequest<HtsProductReviewResponse>(
    `/api/products/${productId}/hts-review`,
  );
  return response.data;
}

export async function createProductHtsReview(
  productId: string,
  input: CreateHtsReviewInput,
) {
  const response = await apiRequest<HtsReviewResponse>(
    `/api/products/${productId}/hts-review`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function updateHtsReview(
  reviewId: string,
  input: UpdateHtsReviewInput,
) {
  const response = await apiRequest<HtsReviewResponse>(
    `/api/hts-reviews/${reviewId}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function getShipmentHtsSummary(shipmentId: string) {
  const response = await apiRequest<HtsShipmentSummaryResponse>(
    `/api/shipments/${shipmentId}/hts-summary`,
  );
  return response.data;
}

export async function getProductAssignedHtsValidation(
  productId: string,
  options?: { refresh?: boolean },
) {
  const query = options?.refresh ? "?refresh=true" : "";
  const response = await apiRequest<{ data: HtsAssignedValidationResult | null }>(
    `/api/products/${productId}/hts-assigned-validation${query}`,
  );
  return response.data;
}

export async function validateProductAssignedHts(productId: string) {
  const response = await apiRequest<{ data: HtsAssignedValidationResult }>(
    `/api/products/${productId}/hts-assigned-validation`,
    { method: "POST" },
  );
  return response.data;
}

export async function recordAssignedHtsValidationDecision(
  productId: string,
  input: HtsAssignedValidationDecisionInput,
) {
  const response = await apiRequest<{ data: HtsAssignedValidationResult }>(
    `/api/products/${productId}/hts-assigned-validation/decision`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function bulkValidateAssignedHts(shipmentId: string) {
  const response = await apiRequest<{ data: HtsAssignedValidationBulkSummary }>(
    `/api/shipments/${shipmentId}/hts-assigned-validation/bulk`,
    { method: "POST" },
  );
  return response.data;
}

export async function listShipmentAssignedHtsValidations(shipmentId: string) {
  const response = await apiRequest<{ data: HtsAssignedValidationResult[] }>(
    `/api/shipments/${shipmentId}/hts-assigned-validation`,
  );
  return response.data;
}

export type HtsRecommendationMeta = {
  product: {
    id: string;
    sku: string;
    productName?: string | null;
    description: string;
    htsCode: string | null;
    countryOfOrigin: string;
  };
  attributes?: ProductClassificationAttributes;
  cbpCrossSearchUrl: string;
  candidateCount: number;
  otherSearchResultCount?: number;
  crossAutomation?: {
    automatedRetrievalEnabled: boolean;
    mode: string;
    note: string;
    officialSearchUrl: string;
  };
  rulingMatches?: Array<{
    rulingNumber: string;
    rulingDate: string | null;
    productDescription: string;
    htsCode: string | null;
    status: string;
    officialUrl: string | null;
    similarityLabel: string;
    factualSimilarities: string[];
    factualDifferences: string[];
    relevanceExplanation: string;
    relevanceScore: number;
  }>;
  griConsiderations?: Array<{
    rule: string;
    title: string;
    reviewExplanation: string;
    requiresManualReview: boolean;
  }>;
  legalNotesMessage?: string;
  clarificationQuestions?: ClarificationQuestion[];
  verifiedMatches?: Array<{
    label: VerifiedMatchLabel;
    score: number;
    similarities: string[];
    differences: string[];
    record: {
      id: string;
      originalDescription: string;
      confirmedHtsCode: string;
      manufacturer: string | null;
      sku: string | null;
      material: string | null;
      primaryFunction: string | null;
      verifiedAt: string | null;
      verificationStatus: string;
      htsEditionId: string | null;
      reviewerIdentifier: string | null;
    };
  }>;
  hybridSearch?: {
    method: string;
    hitCount: number;
    topHits: Array<{
      code: string;
      description: string;
      hybridScore: number;
      matchReasons: string[];
    }>;
  };
  enrichedProductProfile?: ProductEnrichedProfile | null;
  provisionalProductProfile?: ProductEnrichedProfile | null;
  autoWebResearch?: ProductWebResearchAutoRun | null;
  webResearchNote?: string | null;
};

export async function getProductWebResearchAvailability(productId: string) {
  return apiRequest<{ data: ProductWebResearchAvailability }>(
    `/api/products/${productId}/web-research/availability`,
  );
}

export async function getProductWebResearchAutoStatus(productId: string) {
  return apiRequest<{
    data: ProductWebResearchAutoRun | null;
    meta: {
      availability: ProductWebResearchAvailability;
      provisionalProfile: ProductEnrichedProfile | null;
      confirmedProfile: ProductEnrichedProfile | null;
    };
  }>(`/api/products/${productId}/web-research/auto-status`);
}

export async function researchProductOnline(
  productId: string,
  input: RequestProductWebResearchInput = {},
) {
  return apiRequest<{
    data: ProductWebResearchResult;
    meta: { availability: ProductWebResearchAvailability };
  }>(`/api/products/${productId}/web-research`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function confirmProductWebResearch(
  productId: string,
  input: ConfirmProductWebResearchInput,
) {
  return apiRequest<{
    data: {
      profile: ProductEnrichedProfile;
      appliedToClassificationProfile: boolean;
      shouldRerunRecommendations: boolean;
      limit?: number;
      recommendation?: HtsRecommendationRun;
    };
    meta?: HtsRecommendationMeta;
  }>(`/api/products/${productId}/web-research/confirm`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function rejectProductWebResearch(
  productId: string,
  input: RejectProductWebResearchInput,
) {
  return apiRequest<{ data: ProductEnrichedProfile }>(
    `/api/products/${productId}/web-research/reject`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function requestHtsRecommendations(
  productId: string,
  input: RequestHtsRecommendationsInput = {},
) {
  return apiRequest<{
    data: HtsRecommendationRun;
    meta: HtsRecommendationMeta;
  }>(`/api/products/${productId}/hts-recommendations/advanced`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function getClassificationProfile(productId: string) {
  return apiRequest<{
    data: {
      productId: string;
      originalDescription: string;
      profile: Record<string, unknown>;
      understanding: HtsRecommendationRun["productUnderstanding"];
    };
  }>(`/api/products/${productId}/classification-profile`);
}

export async function updateClassificationProfile(
  productId: string,
  input: Record<string, unknown>,
) {
  return apiRequest<{
    data: {
      productId: string;
      profile: Record<string, unknown>;
      understanding: HtsRecommendationRun["productUnderstanding"];
    };
  }>(`/api/products/${productId}/classification-profile`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function listHtsRecommendations(productId: string) {
  const response = await apiRequest<{ data: HtsRecommendationRun[] }>(
    `/api/products/${productId}/hts-recommendations`,
  );
  return response.data;
}

export async function getHtsRecommendationRun(runId: string) {
  const response = await apiRequest<{ data: HtsRecommendationRun }>(
    `/api/hts-recommendations/${runId}`,
  );
  return response.data;
}

export async function bulkHtsRecommendations(
  shipmentId: string,
  input: BulkHtsRecommendationsInput = {},
) {
  return apiRequest<{
    data: {
      shipmentId: string;
      algorithmVersion: string;
      disclaimer: string;
      rows: Array<{
        productId: string;
        sku: string;
        description: string;
        currentHtsCode: string | null;
        recommendationRunId: string | null;
        topSuggestedHtsCode: string | null;
        additionalCandidateCount: number;
        matchingStatus: "completed" | "failed" | "skipped";
        requiresAdditionalInformation: boolean;
        autoApprovalStatus?: string | null;
      }>;
      autoApprovalSummary?: {
        autoApproved: number;
        needsReview: number;
        missingOriginalHts: number;
        validationErrors: number;
      };
    };
  }>(`/api/shipments/${shipmentId}/hts-recommendations/bulk`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function confirmHtsRecommendation(
  productId: string,
  input: ConfirmHtsRecommendationInput,
) {
  return apiRequest<{
    data: {
      reviewId: string;
      productId: string;
      selectedHtsCode: string;
      appliedToProduct: boolean;
      validationStatus: string;
      recommendationRunId: string;
      candidateId: string;
    };
  }>(`/api/products/${productId}/hts-classification/confirm`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateProductClassificationAttributes(
  productId: string,
  attributes: ProductClassificationAttributes,
) {
  return apiRequest<{
    data: { productId: string; attributes: ProductClassificationAttributes };
  }>(`/api/products/${productId}/classification-attributes`, {
    method: "PUT",
    body: JSON.stringify(attributes),
  });
}

export async function listClarificationQuestions(productId: string) {
  return apiRequest<{ data: ClarificationQuestion[] }>(
    `/api/products/${productId}/clarification-questions`,
  );
}

export async function submitClarificationAnswers(
  productId: string,
  input: SubmitClarificationAnswersInput,
) {
  return apiRequest<{
    data: {
      productId: string;
      updatedAttributes: ProductClassificationAttributes;
      answeredCount: number;
      recommendation?: HtsRecommendationRun;
    };
    meta?: HtsRecommendationMeta;
  }>(`/api/products/${productId}/clarification-answers`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function searchVerifiedClassifications(
  params: SearchVerifiedClassificationsInput = {},
) {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.htsCode) query.set("htsCode", params.htsCode);
  if (params.companyId) query.set("companyId", params.companyId);
  if (params.status) query.set("status", params.status);
  if (params.limit) query.set("limit", String(params.limit));
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return apiRequest<{
    data: Array<Record<string, unknown>>;
    meta: { count: number };
  }>(`/api/verified-classifications${suffix}`);
}

export async function createVerifiedClassification(
  input: CreateVerifiedClassificationInput,
) {
  return apiRequest<{ data: Record<string, unknown> }>(
    `/api/verified-classifications`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function hybridSemanticSearch(input: {
  query: string;
  editionId: string;
  limit?: number;
}) {
  return apiRequest<{
    data: Array<{
      code: string;
      description: string;
      hybridScore: number;
      matchReasons: string[];
    }>;
    meta: Record<string, unknown>;
  }>(`/api/hts/semantic-search`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function importHtsReference(input: {
  file: File;
  editionLabel: string;
  revisionNumber?: string;
  publicationDate?: string;
  source?: string;
  sourceUrl?: string;
  sourceFilename?: string;
  effectiveFrom?: string;
  activateOnImport?: boolean;
  confirmPartialImport?: boolean;
  importToken: string;
}) {
  const form = new FormData();
  form.set("file", input.file);
  form.set("editionLabel", input.editionLabel);
  form.set("source", input.source ?? "USITC Harmonized Tariff Schedule");
  if (input.revisionNumber) form.set("revisionNumber", input.revisionNumber);
  if (input.publicationDate) form.set("publicationDate", input.publicationDate);
  if (input.sourceUrl) form.set("sourceUrl", input.sourceUrl);
  if (input.sourceFilename) form.set("sourceFilename", input.sourceFilename);
  if (input.effectiveFrom) form.set("effectiveFrom", input.effectiveFrom);
  if (input.activateOnImport != null) {
    form.set("activateOnImport", String(input.activateOnImport));
  }
  if (input.confirmPartialImport != null) {
    form.set("confirmPartialImport", String(input.confirmPartialImport));
  }
  form.set("importToken", input.importToken);

  let response: Response;
  try {
    response = await authorizedFetch("/api/hts/editions/import", {
      method: "POST",
      body: form,
    });
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error(
        "HTS import connection dropped (Failed to fetch). On Free beta a full USITC CSV can restart the API — retry once health is green, or use a smaller official sample.",
      );
    }
    throw err;
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    if (response.status === 413 && payload?.error) {
      throw new Error(payload.error);
    }
    if (
      response.status === 502 ||
      response.status === 503 ||
      response.status === 504
    ) {
      throw new Error(
        payload?.error ??
          `HTS import failed (${response.status}). Free beta likely ran out of memory mid-import — retry after /api/health is ok; large CSVs now import in batches.`,
      );
    }
    throw new Error(payload?.error ?? `Import failed (${response.status})`);
  }
  return (await response.json()) as HtsImportResponse;
}

export async function listShipmentHtsAutoApprovals(shipmentId: string) {
  const response = await apiRequest<{ data: HtsAutoApprovalRecord[] }>(
    `/api/shipments/${shipmentId}/hts-auto-approvals`,
  );
  return response.data;
}

export async function prepareShipmentHtsClassification(shipmentId: string) {
  const response = await apiRequest<{ data: HtsAutoApprovalRecord[] }>(
    `/api/shipments/${shipmentId}/hts-auto-approvals/prepare`,
    { method: "POST" },
  );
  return response.data;
}

export async function getProductHtsAutoApproval(productId: string) {
  return apiRequest<{
    data: HtsAutoApprovalRecord | null;
    history: HtsAutoApprovalHistoryRecord[];
  }>(`/api/products/${productId}/hts-auto-approval`);
}

export async function reopenProductHtsAutoApproval(productId: string) {
  return apiRequest<{ data: HtsAutoApprovalRecord }>(
    `/api/products/${productId}/hts-auto-approval/reopen`,
    { method: "POST" },
  );
}

export async function overrideProductHtsAutoApproval(
  productId: string,
  reason?: string,
) {
  return apiRequest<{ data: HtsAutoApprovalRecord }>(
    `/api/products/${productId}/hts-auto-approval/override`,
    { method: "POST", body: JSON.stringify({ reason: reason ?? null }) },
  );
}

export type ClientHtsCompanyMapping = {
  status: "matched" | "ambiguous" | "not_found";
  query: string;
  matchedCompanyId: string | null;
  matchedCompanyName: string | null;
  matchedCompanyCode: string | null;
  candidates: Array<{ id: string; name: string; code: string }>;
  message: string;
};

export type ClientHtsImportPreview = {
  mapping: ClientHtsCompanyMapping;
  summary: {
    accepted: number;
    excluded: number;
    duplicates: number;
    flagged: number;
    totalSourceRows: number;
    productLineRows: number;
    sourceLabel: string;
    disclaimer: string;
  };
  acceptedSample: Array<Record<string, unknown>>;
  excludedSample: Array<Record<string, unknown>>;
  duplicateSample: Array<Record<string, unknown>>;
  flaggedSample: Array<Record<string, unknown>>;
  applyRequested: boolean;
  applied: boolean;
  blockedReason: string | null;
  disclaimer: string;
};

export async function mapClientHtsCompany(params: {
  clientKey?: "db_imports" | "jt_computers" | "generic";
  query?: string;
}) {
  const query = new URLSearchParams();
  query.set("clientKey", params.clientKey ?? "db_imports");
  if (params.query) query.set("query", params.query);
  const response = await apiRequest<{ data: ClientHtsCompanyMapping }>(
    `/api/client-hts-references/map-company?${query.toString()}`,
  );
  return response.data;
}

export async function listClientHtsReferences(companyId: string) {
  const query = new URLSearchParams({ companyId });
  return apiRequest<{
    data: Array<Record<string, unknown>>;
    meta: { disclaimer: string };
  }>(`/api/client-hts-references?${query.toString()}`);
}

export async function previewClientHtsWorkbook(input: {
  file: File;
  clientKey?: "db_imports" | "jt_computers" | "generic";
  companyId?: string;
  sourceLabel?: string;
}) {
  const form = new FormData();
  form.set("file", input.file);
  form.set("clientKey", input.clientKey ?? "db_imports");
  if (input.companyId) form.set("companyId", input.companyId);
  if (input.sourceLabel) form.set("sourceLabel", input.sourceLabel);
  const response = await authorizedFetch("/api/client-hts-references/preview", {
    method: "POST",
    body: form,
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(payload?.error ?? `Preview failed (${response.status})`);
  }
  const payload = (await response.json()) as { data: ClientHtsImportPreview };
  return payload.data;
}

export async function importClientHtsWorkbook(input: {
  file: File;
  clientKey?: "db_imports" | "jt_computers" | "generic";
  companyId: string;
  sourceLabel?: string;
}) {
  const form = new FormData();
  form.set("file", input.file);
  form.set("clientKey", input.clientKey ?? "db_imports");
  form.set("companyId", input.companyId);
  if (input.sourceLabel) form.set("sourceLabel", input.sourceLabel);
  const response = await authorizedFetch("/api/client-hts-references/import", {
    method: "POST",
    body: form,
  });
  const payload = (await response.json().catch(() => null)) as {
    error?: string;
    data?: Record<string, unknown>;
  } | null;
  if (!response.ok) {
    throw new Error(payload?.error ?? `Import failed (${response.status})`);
  }
  return payload?.data ?? {};
}
