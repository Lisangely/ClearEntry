import type {
  CreateComparisonInput,
  DocumentComparison,
  DocumentComparisonListResponse,
  DocumentComparisonResponse,
  DocumentComparisonResult,
  DocumentComparisonResultsResponse,
  UpdateComparisonResultInput,
} from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export async function listShipmentComparisons(
  shipmentId: string,
): Promise<DocumentComparison[]> {
  const response = await apiRequest<DocumentComparisonListResponse>(
    `/api/shipments/${shipmentId}/comparisons`,
  );
  return response.data;
}

export async function createShipmentComparison(
  shipmentId: string,
  input: CreateComparisonInput,
): Promise<DocumentComparison> {
  const response = await apiRequest<DocumentComparisonResponse>(
    `/api/shipments/${shipmentId}/comparisons`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function getComparison(
  comparisonId: string,
): Promise<DocumentComparison> {
  const response = await apiRequest<DocumentComparisonResponse>(
    `/api/comparisons/${comparisonId}`,
  );
  return response.data;
}

export async function listComparisonResults(
  comparisonId: string,
): Promise<DocumentComparisonResult[]> {
  const response = await apiRequest<DocumentComparisonResultsResponse>(
    `/api/comparisons/${comparisonId}/results`,
  );
  return response.data;
}

export async function updateComparisonResult(
  resultId: string,
  input: UpdateComparisonResultInput,
): Promise<DocumentComparisonResult> {
  const response = await apiRequest<{ data: DocumentComparisonResult }>(
    `/api/comparison-results/${resultId}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}
