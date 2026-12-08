import type {
  AiExtractionSettings,
  AiExtractionSettingsResponse,
  ApplyTransportFieldsInput,
  ApplyTransportFieldsResponse,
  CancelBrowserOcrInput,
  DocumentExtraction,
  DocumentExtractionListResponse,
  DocumentExtractionResponse,
  ExtractionJob,
  ExtractionJobResponse,
  ImportExtractionInput,
  ImportExtractionResponse,
  RejectExtractionInput,
  StartAiScanInput,
  SubmitBrowserOcrInput,
  UpdateExtractionDraftInput,
  UpdatePackingListDraftInput,
  UpdateTransportDraftInput,
} from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export interface TransportComparisonResponse {
  data: {
    documentId: string;
    shipmentId: string;
    extractionId: string;
    documentType: string;
    shipmentUpdatedAt: string;
    transport: import("@clearentry/shared").ExtractedTransportDocument;
    comparisons: import("@clearentry/shared").TransportFieldComparison[];
  };
}

export async function extractDocument(
  documentId: string,
): Promise<DocumentExtraction> {
  const response = await apiRequest<DocumentExtractionResponse>(
    `/api/documents/${documentId}/extract`,
    { method: "POST" },
  );
  return response.data;
}

export async function startAiScan(
  documentId: string,
  input: StartAiScanInput = { force: false },
): Promise<ExtractionJob> {
  const response = await apiRequest<ExtractionJobResponse>(
    `/api/documents/${documentId}/scan-ai`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function getAiScanJob(
  documentId: string,
): Promise<ExtractionJob> {
  const response = await apiRequest<ExtractionJobResponse>(
    `/api/documents/${documentId}/scan-ai`,
  );
  return response.data;
}

export async function getExtractionJob(
  jobId: string,
): Promise<ExtractionJob> {
  const response = await apiRequest<ExtractionJobResponse>(
    `/api/extraction-jobs/${jobId}`,
  );
  return response.data;
}

export async function getAiExtractionSettings(): Promise<AiExtractionSettings> {
  const response = await apiRequest<AiExtractionSettingsResponse>(
    `/api/ai-extraction/settings`,
  );
  return response.data;
}

export async function submitBrowserOcr(
  documentId: string,
  input: SubmitBrowserOcrInput,
): Promise<ExtractionJob> {
  const response = await apiRequest<ExtractionJobResponse>(
    `/api/documents/${documentId}/browser-ocr`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function cancelBrowserOcr(
  documentId: string,
  input: CancelBrowserOcrInput = {},
): Promise<ExtractionJob> {
  const response = await apiRequest<ExtractionJobResponse>(
    `/api/documents/${documentId}/browser-ocr/cancel`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function getTransportComparison(
  documentId: string,
): Promise<TransportComparisonResponse["data"]> {
  const response = await apiRequest<TransportComparisonResponse>(
    `/api/documents/${documentId}/transport-comparison`,
  );
  return response.data;
}

export async function applyTransportFields(
  documentId: string,
  input: ApplyTransportFieldsInput,
): Promise<ApplyTransportFieldsResponse["data"]> {
  const response = await apiRequest<ApplyTransportFieldsResponse>(
    `/api/documents/${documentId}/transport-apply`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function getDocumentReview(
  documentId: string,
): Promise<DocumentExtraction> {
  const response = await apiRequest<DocumentExtractionResponse>(
    `/api/documents/${documentId}/review`,
  );
  return response.data;
}

export async function getExtraction(
  extractionId: string,
): Promise<DocumentExtraction> {
  const response = await apiRequest<DocumentExtractionResponse>(
    `/api/extractions/${extractionId}`,
  );
  return response.data;
}

export async function listDocumentExtractions(
  documentId: string,
): Promise<DocumentExtraction[]> {
  const response = await apiRequest<DocumentExtractionListResponse>(
    `/api/documents/${documentId}/extractions`,
  );
  return response.data;
}

export async function updateDocumentReview(
  documentId: string,
  input:
    | UpdateExtractionDraftInput
    | UpdatePackingListDraftInput
    | UpdateTransportDraftInput,
): Promise<DocumentExtraction> {
  const response = await apiRequest<DocumentExtractionResponse>(
    `/api/documents/${documentId}/review`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function updateExtractionDraft(
  extractionId: string,
  input: UpdateExtractionDraftInput,
): Promise<DocumentExtraction> {
  const response = await apiRequest<DocumentExtractionResponse>(
    `/api/extractions/${extractionId}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function approveDocumentReview(
  documentId: string,
  input: ImportExtractionInput = {},
): Promise<ImportExtractionResponse> {
  return apiRequest<ImportExtractionResponse>(
    `/api/documents/${documentId}/review/approve`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function rejectDocumentReview(
  documentId: string,
  input: RejectExtractionInput = {},
): Promise<DocumentExtraction> {
  const response = await apiRequest<DocumentExtractionResponse>(
    `/api/documents/${documentId}/review/reject`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function importExtraction(
  extractionId: string,
  input: ImportExtractionInput = {},
): Promise<ImportExtractionResponse> {
  return apiRequest<ImportExtractionResponse>(
    `/api/extractions/${extractionId}/import`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export interface FieldRecoveryCandidate {
  value: string;
  labelMatched: string;
  accepted: boolean;
  rejectReason?: string;
  source: SourceLocationLike | null;
}

type SourceLocationLike = {
  pageNumber: number;
  boundingBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
  sourceText?: string | null;
  confidence?: number | null;
  extractionMethod?: string | null;
};

export interface FieldRecoveryResult {
  fieldPath: string;
  value: string | null;
  status: string;
  source: SourceLocationLike | null;
  candidates: FieldRecoveryCandidate[];
  recoverySource?: string;
  warnings: string[];
  message: string;
}

/** Targeted missing-field recovery for review UI. */
export async function recoverExtractionField(
  documentId: string,
  fieldPath: string,
): Promise<FieldRecoveryResult> {
  const response = await apiRequest<{ data: FieldRecoveryResult }>(
    `/api/documents/${documentId}/review/recover-field`,
    {
      method: "POST",
      body: JSON.stringify({ fieldPath }),
    },
  );
  return response.data;
}

export async function listDocumentOcrSegments(
  documentId: string,
  extractionId?: string,
) {
  const query = extractionId
    ? `?extractionId=${encodeURIComponent(extractionId)}`
    : "";
  const response = await apiRequest<{
    data: import("@clearentry/shared").OcrSegmentDto[];
  }>(`/api/documents/${documentId}/ocr-segments${query}`);
  return response.data;
}

export async function assignManualMapping(
  documentId: string,
  input: import("@clearentry/shared").AssignManualMappingInput,
) {
  const response = await apiRequest<{
    data: {
      mapping: import("@clearentry/shared").ManualSourceMapping;
      extraction: DocumentExtraction;
    };
  }>(`/api/documents/${documentId}/review/manual-mapping`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return response.data;
}

export async function runRegionOcr(
  documentId: string,
  input: import("@clearentry/shared").RegionOcrRequest,
) {
  const response = await apiRequest<{
    data: {
      text: string;
      pageNumber: number;
      boundingBox: import("@clearentry/shared").SourceBoundingBox;
      method: "region_ocr";
      confidence: number | null;
    };
  }>(`/api/documents/${documentId}/review/region-ocr`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return response.data;
}

export async function revertManualMapping(
  extractionId: string,
  mappingId: string,
): Promise<DocumentExtraction> {
  const response = await apiRequest<DocumentExtractionResponse>(
    `/api/extractions/${extractionId}/manual-mapping/${mappingId}`,
    { method: "DELETE" },
  );
  return response.data;
}
