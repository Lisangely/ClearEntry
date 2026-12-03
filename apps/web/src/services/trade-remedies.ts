import type {
  ProductAdcvdPayload,
  ProductAdditionalTariffsPayload,
  ProductAdcvdReview,
  ProductTariffReview,
  ReviewProductAdcvdInput,
  ReviewProductTariffInput,
  TradeRemediesShipmentSummary,
} from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export async function getProductAdditionalTariffs(
  productId: string,
  entryDate?: string,
) {
  const query = entryDate
    ? `?entryDate=${encodeURIComponent(entryDate)}`
    : "";
  const response = await apiRequest<{ data: ProductAdditionalTariffsPayload }>(
    `/api/products/${productId}/additional-tariffs${query}`,
  );
  return response.data;
}

export async function reviewProductAdditionalTariff(
  productId: string,
  input: ReviewProductTariffInput,
) {
  const response = await apiRequest<{ data: ProductTariffReview }>(
    `/api/products/${productId}/additional-tariffs/review`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function getProductAdcvdReview(productId: string) {
  const response = await apiRequest<{ data: ProductAdcvdPayload }>(
    `/api/products/${productId}/adcvd-review`,
  );
  return response.data;
}

export async function reviewProductAdcvd(
  productId: string,
  input: ReviewProductAdcvdInput,
) {
  const response = await apiRequest<{ data: ProductAdcvdReview }>(
    `/api/products/${productId}/adcvd-review`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}

export async function getShipmentTradeRemediesSummary(shipmentId: string) {
  const response = await apiRequest<{ data: TradeRemediesShipmentSummary }>(
    `/api/shipments/${shipmentId}/trade-remedies-summary`,
  );
  return response.data;
}
