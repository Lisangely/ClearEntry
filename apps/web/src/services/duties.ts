import type {
  CreateDutyEstimateInput,
  DutyEstimateResponse,
  DutyShipmentSummaryResponse,
  ReviewDutyEstimateInput,
} from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export async function getProductDutyEstimate(productId: string) {
  return apiRequest<{
    data: DutyEstimateResponse["data"] | null;
    meta: {
      productId: string;
      shipmentId: string;
      productHtsCode: string | null;
      originCountry: string;
      currency: string;
      disclaimer: string;
    };
  }>(`/api/products/${productId}/duty-estimate`);
}

export async function createProductDutyEstimate(
  productId: string,
  input: CreateDutyEstimateInput,
) {
  const response = await apiRequest<DutyEstimateResponse>(
    `/api/products/${productId}/duty-estimate`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function reviewDutyEstimate(
  estimateId: string,
  input: ReviewDutyEstimateInput,
) {
  const response = await apiRequest<DutyEstimateResponse>(
    `/api/duty-estimates/${estimateId}/review`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function getShipmentDutySummary(shipmentId: string) {
  const response = await apiRequest<DutyShipmentSummaryResponse>(
    `/api/shipments/${shipmentId}/duty-summary`,
  );
  return response.data;
}
