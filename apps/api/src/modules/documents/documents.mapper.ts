import {
  isPreviewableMimeType,
  type DocumentType,
  type ShipmentDocument,
} from "@clearentry/shared";
import type { companies, documents, shipments } from "../../database/schema";

type DocumentRow = typeof documents.$inferSelect;
type ShipmentRow = typeof shipments.$inferSelect;
type CompanyRow = typeof companies.$inferSelect;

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

export function mapDocument(
  row: DocumentRow,
  shipment: Pick<ShipmentRow, "id" | "reference">,
  company: Pick<CompanyRow, "id" | "name" | "code">,
): ShipmentDocument {
  return {
    id: row.id,
    shipmentId: row.shipmentId,
    documentType: row.documentType as DocumentType,
    originalFilename: row.originalFilename,
    mimeType: row.mimeType,
    fileSize: Number(row.fileSize),
    notes: row.notes,
    uploadedAt: toIso(row.uploadedAt),
    previewable: isPreviewableMimeType(row.mimeType),
    downloadUrl: `/api/documents/${row.id}/download`,
    shipment: {
      id: shipment.id,
      reference: shipment.reference,
    },
    company: {
      id: company.id,
      name: company.name,
      code: company.code,
    },
  };
}
