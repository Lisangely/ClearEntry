import type {
  CreateProductInput,
  Product,
  ProductListResponse,
  ProductResponse,
  ProductTotals,
  UpdateProductInput,
} from "@clearentry/shared";
import { fromMinorUnits } from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export async function listProducts(
  shipmentId: string,
  search?: string,
): Promise<ProductListResponse> {
  const query = new URLSearchParams();
  if (search?.trim()) {
    query.set("search", search.trim());
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return apiRequest<ProductListResponse>(
    `/api/shipments/${shipmentId}/products${suffix}`,
  );
}

export async function createProduct(
  shipmentId: string,
  input: CreateProductInput | Record<string, unknown>,
): Promise<ProductResponse> {
  return apiRequest<ProductResponse>(`/api/shipments/${shipmentId}/products`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateProduct(
  productId: string,
  input: UpdateProductInput | Record<string, unknown>,
): Promise<ProductResponse> {
  return apiRequest<ProductResponse>(`/api/products/${productId}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function deleteProduct(
  productId: string,
): Promise<{ meta: ProductTotals }> {
  return apiRequest<{ meta: ProductTotals }>(`/api/products/${productId}`, {
    method: "DELETE",
  });
}

/** Form values use major currency units for unit price. */
export function productToFormValues(product: Product) {
  return {
    sku: product.sku,
    productName: product.productName ?? "",
    description: product.description,
    htsCode: product.htsCode ?? "",
    countryOfOrigin: product.countryOfOrigin,
    quantity: String(product.quantity),
    unitOfMeasure: product.unitOfMeasure,
    unitPrice: String(fromMinorUnits(product.unitPrice)),
    grossWeight: product.grossWeight == null ? "" : String(product.grossWeight),
    netWeight: product.netWeight == null ? "" : String(product.netWeight),
    notes: product.notes ?? "",
  };
}
