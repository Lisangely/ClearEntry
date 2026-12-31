import type { Chapter98ClassificationRecord } from "@clearentry/shared";
import { apiRequest, authorizedFetch } from "@/services/api";

export async function getProductReturnedGoods(productId: string) {
  return apiRequest<{ data: Chapter98ClassificationRecord }>(
    `/api/products/${productId}/returned-goods`,
  );
}

export async function updateProductReturnedGoods(
  productId: string,
  input: Record<string, unknown>,
) {
  return apiRequest<{ data: Chapter98ClassificationRecord }>(
    `/api/products/${productId}/returned-goods`,
    { method: "PATCH", body: JSON.stringify(input) },
  );
}

export async function revalidateProductReturnedGoods(productId: string) {
  return apiRequest<{ data: Chapter98ClassificationRecord }>(
    `/api/products/${productId}/returned-goods/revalidate`,
    { method: "POST" },
  );
}

export async function approveProductReturnedGoods(
  productId: string,
  notes?: string,
) {
  return apiRequest<{ data: Chapter98ClassificationRecord }>(
    `/api/products/${productId}/returned-goods/approve`,
    { method: "POST", body: JSON.stringify({ notes }) },
  );
}

export async function rejectProductReturnedGoods(
  productId: string,
  reason: string,
) {
  return apiRequest<{ data: Chapter98ClassificationRecord }>(
    `/api/products/${productId}/returned-goods/reject`,
    { method: "POST", body: JSON.stringify({ reason }) },
  );
}

export async function setShipmentReturnedGoods(
  shipmentId: string,
  containsReturnedGoods: boolean,
) {
  return apiRequest<{ data: { shipmentId: string; containsReturnedGoods: boolean } }>(
    `/api/shipments/${shipmentId}/returned-goods`,
    {
      method: "PATCH",
      body: JSON.stringify({ containsReturnedGoods }),
    },
  );
}

export async function downloadCommercialInvoice(
  shipmentId: string,
  format: "xlsx" | "pdf",
) {
  const response = await authorizedFetch(
    `/api/shipments/${shipmentId}/commercial-invoice.${format}`,
  );
  if (!response.ok) {
    throw new Error("Unable to export commercial invoice");
  }
  const warnings = Number(response.headers.get("X-ClearEntry-Review-Warnings") ?? "0");
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `commercial-invoice.${format}`;
  link.click();
  URL.revokeObjectURL(url);
  return { unresolvedReturnedGoods: Number.isFinite(warnings) ? warnings : 0 };
}
