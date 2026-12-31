import type {
  Shipment,
  ShipmentCompanySummary,
  ShipmentStatus,
  TransportationMode,
} from "@clearentry/shared";
import type { companies, shipments } from "../../database/schema";

type ShipmentRow = typeof shipments.$inferSelect;
type CompanyRow = typeof companies.$inferSelect;

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (typeof value === "number") {
    return new Date(value).toISOString();
  }

  return new Date(value).toISOString();
}

function toDateOnly(value: Date | number | string | null | undefined) {
  const iso = toIso(value);
  return iso ? iso.slice(0, 10) : null;
}

export interface ShipmentMetrics {
  productCount?: number;
  documentCount?: number;
  totalQuantity?: number;
  totalDeclaredValue?: number;
}

export function mapShipment(
  row: ShipmentRow,
  company: Pick<CompanyRow, "id" | "name" | "code">,
  metrics: ShipmentMetrics = {},
): Shipment {
  const companySummary: ShipmentCompanySummary = {
    id: company.id,
    name: company.name,
    code: company.code,
  };

  return {
    id: row.id,
    reference: row.reference,
    companyId: row.companyId,
    company: companySummary,
    description: row.description,
    docketNumber: row.docketNumber ?? null,
    originCountry: row.originCountry,
    destinationCountry: row.destinationCountry,
    supplier: row.supplier,
    consignee: row.consignee,
    transportationMode: row.transportationMode as TransportationMode,
    billOfLadingNumber: row.billOfLadingNumber,
    containerNumber: row.containerNumber,
    estimatedDeparture: toDateOnly(row.estimatedDeparture),
    estimatedArrival: toDateOnly(row.estimatedArrival),
    currency: row.currency,
    status: row.status as ShipmentStatus,
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
    productCount: metrics.productCount ?? 0,
    documentCount: metrics.documentCount ?? 0,
    totalQuantity: metrics.totalQuantity ?? 0,
    totalDeclaredValue: metrics.totalDeclaredValue ?? 0,
    containsReturnedGoods: Boolean(row.containsReturnedGoods),
  };
}
