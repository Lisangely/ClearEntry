import type {
  CreateShipmentInput,
  ListShipmentsQuery,
  Shipment,
  ShipmentDetails,
  ShipmentListResponse,
  ShipmentResponse,
  ShipmentStatus,
  UpdateShipmentInput,
} from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export interface ListShipmentsParams {
  search?: string;
  status?: ShipmentStatus | "all";
  companyId?: string;
  originCountry?: string;
}

export async function listShipments(
  params: ListShipmentsParams = {},
): Promise<Shipment[]> {
  const query = new URLSearchParams();

  if (params.search?.trim()) {
    query.set("search", params.search.trim());
  }
  if (params.status && params.status !== "all") {
    query.set("status", params.status);
  }
  if (params.companyId) {
    query.set("companyId", params.companyId);
  }
  if (params.originCountry?.trim()) {
    query.set("originCountry", params.originCountry.trim());
  }

  const suffix = query.toString() ? `?${query.toString()}` : "";
  const response = await apiRequest<ShipmentListResponse>(
    `/api/shipments${suffix}`,
  );
  return response.data;
}

export async function getShipment(id: string): Promise<ShipmentDetails> {
  const response = await apiRequest<ShipmentResponse>(`/api/shipments/${id}`);
  return response.data;
}

export async function createShipment(
  input: CreateShipmentInput,
): Promise<ShipmentDetails> {
  const response = await apiRequest<ShipmentResponse>("/api/shipments", {
    method: "POST",
    body: JSON.stringify(serializeShipmentPayload(input)),
  });
  return response.data;
}

export async function updateShipment(
  id: string,
  input: UpdateShipmentInput,
): Promise<ShipmentDetails> {
  const response = await apiRequest<ShipmentResponse>(`/api/shipments/${id}`, {
    method: "PATCH",
    body: JSON.stringify(serializeShipmentPayload(input)),
  });
  return response.data;
}

export async function deleteShipment(
  id: string,
): Promise<{ id: string; reference: string }> {
  const response = await apiRequest<{ data: { id: string; reference: string } }>(
    `/api/shipments/${id}`,
    { method: "DELETE" },
  );
  return response.data;
}

function serializeShipmentPayload(
  input: CreateShipmentInput | UpdateShipmentInput | ListShipmentsQuery,
) {
  return JSON.parse(
    JSON.stringify(input, (_key, value) => {
      if (value instanceof Date) {
        return value.toISOString().slice(0, 10);
      }
      return value;
    }),
  );
}
