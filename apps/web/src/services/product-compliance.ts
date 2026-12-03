import type {
  ProductComplianceWarning,
  ProductMaterialProfile,
  ShipmentComplianceSummary,
  UpdateComplianceWarningInput,
  UpdateProductMaterialProfileInput,
} from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export async function screenProductCompliance(productId: string) {
  return apiRequest<{ data: ProductComplianceWarning[] }>(
    `/api/products/${productId}/compliance-screen`,
    { method: "POST" },
  );
}

export async function listProductComplianceWarnings(productId: string) {
  const response = await apiRequest<{ data: ProductComplianceWarning[] }>(
    `/api/products/${productId}/compliance-warnings`,
  );
  return response.data;
}

export async function screenShipmentCompliance(shipmentId: string) {
  return apiRequest<{ data: ProductComplianceWarning[] }>(
    `/api/shipments/${shipmentId}/compliance-screen`,
    { method: "POST" },
  );
}

export async function getShipmentComplianceSummary(shipmentId: string) {
  const response = await apiRequest<{ data: ShipmentComplianceSummary }>(
    `/api/shipments/${shipmentId}/compliance-summary`,
  );
  return response.data;
}

export async function updateComplianceWarning(
  warningId: string,
  input: UpdateComplianceWarningInput,
) {
  return apiRequest<{ data: ProductComplianceWarning }>(
    `/api/compliance-warnings/${warningId}`,
    { method: "PATCH", body: JSON.stringify(input) },
  );
}

export async function getProductMaterialProfile(productId: string) {
  const response = await apiRequest<{ data: ProductMaterialProfile | null }>(
    `/api/products/${productId}/material-profile`,
  );
  return response.data;
}

export async function updateProductMaterialProfile(
  productId: string,
  input: UpdateProductMaterialProfileInput,
) {
  return apiRequest<{ data: ProductMaterialProfile | null }>(
    `/api/products/${productId}/material-profile`,
    { method: "PUT", body: JSON.stringify(input) },
  );
}
