import { lineTotalMinor, type Product } from "@clearentry/shared";
import type { products } from "../../database/schema";

type ProductRow = typeof products.$inferSelect;

type ProductMapRow = {
  id: string;
  shipmentId: string;
  sku: string;
  productName: string | null;
  description: string;
  htsCode: string | null;
  countryOfOrigin: string;
  quantity: number | string;
  unitOfMeasure: string;
  unitPrice: number | string;
  grossWeight: number | string | null;
  netWeight: number | string | null;
  notes: string | null;
  createdAt: Date | number | string;
  updatedAt: Date | number | string;
} & Record<string, unknown>;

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

export function mapProduct(row: ProductRow | ProductMapRow, currency: string): Product {
  const quantity = Number(row.quantity);
  const unitPrice = Number(row.unitPrice);

  return {
    id: row.id,
    shipmentId: row.shipmentId,
    sku: row.sku,
    productName: (row.productName as string | null | undefined) ?? null,
    description: String(row.description),
    htsCode: (row.htsCode as string | null | undefined) ?? null,
    countryOfOrigin: row.countryOfOrigin,
    quantity,
    unitOfMeasure: row.unitOfMeasure,
    unitPrice,
    lineTotal: lineTotalMinor(quantity, unitPrice),
    currency,
    grossWeight: row.grossWeight == null ? null : Number(row.grossWeight),
    netWeight: row.netWeight == null ? null : Number(row.netWeight),
    notes: (row.notes as string | null | undefined) ?? null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    documentHtsCode: (row.documentHtsCode as string | null | undefined) ?? null,
    documentHtsLookup:
      "documentHtsLookup" in row ? ((row.documentHtsLookup as string | null) ?? null) : null,
    sourceTariffCode:
      "sourceTariffCode" in row ? ((row.sourceTariffCode as string | null) ?? null) : null,
    sourceDocumentId: (row.sourceDocumentId as string | null | undefined) ?? null,
    sourceWorksheetName: (row.sourceWorksheetName as string | null | undefined) ?? null,
    sourceWorksheetIndex:
      row.sourceWorksheetIndex == null ? null : Number(row.sourceWorksheetIndex),
    sourceRowNumber: row.sourceRowNumber == null ? null : Number(row.sourceRowNumber),
    sourceExtendedValue:
      row.sourceExtendedValue == null ? null : Number(row.sourceExtendedValue),
    unitPriceDerived: Boolean(row.unitPriceDerived),
    skuGenerated: Boolean(row.skuGenerated),
    importOperationId: (row.importOperationId as string | null | undefined) ?? null,
    isReturnedGoods:
      "isReturnedGoods" in row ? Boolean(row.isReturnedGoods) : null,
    documentChapter98HtsCode:
      "documentChapter98HtsCode" in row
        ? ((row.documentChapter98HtsCode as string | null) ?? null)
        : null,
    chapter98HtsCode:
      "chapter98HtsCode" in row
        ? ((row.chapter98HtsCode as string | null) ?? null)
        : null,
    chapter98ValidationStatus:
      "chapter98ValidationStatus" in row
        ? ((row.chapter98ValidationStatus as string | null) ?? null)
        : null,
    returnedGoodsStatus:
      "returnedGoodsStatus" in row
        ? ((row.returnedGoodsStatus as string | null) ?? null)
        : null,
    returnReason:
      "returnReason" in row ? ((row.returnReason as string | null) ?? null) : null,
    originalExportDate:
      "originalExportDate" in row
        ? ((row.originalExportDate as string | null) ?? null)
        : null,
    returnDate:
      "returnDate" in row ? ((row.returnDate as string | null) ?? null) : null,
    countryOfExport:
      "countryOfExport" in row
        ? ((row.countryOfExport as string | null) ?? null)
        : null,
    chapter98EligibilityStatus:
      "chapter98EligibilityStatus" in row
        ? ((row.chapter98EligibilityStatus as string | null) ?? null)
        : null,
    chapter98ReviewNotes:
      "chapter98ReviewNotes" in row
        ? ((row.chapter98ReviewNotes as string | null) ?? null)
        : null,
    chapter98ApprovalMethod:
      "chapter98ApprovalMethod" in row
        ? ((row.chapter98ApprovalMethod as string | null) ?? null)
        : null,
    chapter98HtsEdition:
      "chapter98HtsEdition" in row
        ? ((row.chapter98HtsEdition as string | null) ?? null)
        : null,
  };
}
