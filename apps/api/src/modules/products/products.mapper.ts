import { lineTotalMinor, type Product } from "@clearentry/shared";
import type { products } from "../../database/schema";

type ProductRow = typeof products.$inferSelect;

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) {
    return new Date(0).toISOString();
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (typeof value === "number") {
    return new Date(value).toISOString();
  }

  return new Date(value).toISOString();
}

export function mapProduct(row: ProductRow, currency: string): Product {
  const quantity = Number(row.quantity);
  const unitPrice = Number(row.unitPrice);

  return {
    id: row.id,
    shipmentId: row.shipmentId,
    sku: row.sku,
    productName: row.productName ?? null,
    description: row.description,
    htsCode: row.htsCode,
    countryOfOrigin: row.countryOfOrigin,
    quantity,
    unitOfMeasure: row.unitOfMeasure,
    unitPrice,
    lineTotal: lineTotalMinor(quantity, unitPrice),
    currency,
    grossWeight: row.grossWeight == null ? null : Number(row.grossWeight),
    netWeight: row.netWeight == null ? null : Number(row.netWeight),
    notes: row.notes,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}
