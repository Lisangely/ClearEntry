import { and, eq, isNotNull } from "drizzle-orm";
import type { Database } from "../../database/client";
import { isPostgresProvider } from "../../database/postgres/pool";
import { getAppPostgresPool } from "../../database/postgres/pool";
import { products } from "../../database/schema";

export interface ExistingSourceProduct {
  id: string;
  sourceDocumentId: string | null;
  sourceExtractionId: string | null;
  sourceWorksheetIndex: number | null;
  sourceRowNumber: number | null;
  productName: string | null;
  description: string;
  quantity: number;
  countryOfOrigin: string;
  unitPrice: number;
  htsCode: string | null;
  documentHtsCode: string | null;
  sourceTariffCode: string | null;
  importedSnapshotJson: string | null;
}

export function sourceRowIdentity(input: {
  sourceDocumentId: string | null | undefined;
  sourceWorksheetIndex: number | null | undefined;
  sourceRowNumber: number | null | undefined;
}): string | null {
  if (
    !input.sourceDocumentId ||
    input.sourceRowNumber == null ||
    input.sourceWorksheetIndex == null
  ) {
    return null;
  }
  return `${input.sourceDocumentId}:${input.sourceWorksheetIndex}:${input.sourceRowNumber}`;
}

export async function listSourceProductsForDocument(
  database: Database,
  shipmentId: string,
  documentId: string,
): Promise<ExistingSourceProduct[]> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<{
      id: string;
      source_document_id: string | null;
      source_extraction_id: string | null;
      source_worksheet_index: number | null;
      source_row_number: number | null;
      product_name: string | null;
      description: string;
      quantity: number | string;
      country_of_origin: string;
      unit_price: number | string;
      hts_code: string | null;
      document_hts_code: string | null;
      source_tariff_code: string | null;
      imported_snapshot_json: string | null;
    }>(
      `SELECT id, source_document_id, source_extraction_id, source_worksheet_index,
              source_row_number, product_name, description, quantity, country_of_origin,
              unit_price,       hts_code, document_hts_code, source_tariff_code, imported_snapshot_json
       FROM products
       WHERE shipment_id = $1 AND source_document_id = $2`,
      [shipmentId, documentId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      sourceDocumentId: row.source_document_id,
      sourceExtractionId: row.source_extraction_id,
      sourceWorksheetIndex:
        row.source_worksheet_index == null
          ? null
          : Number(row.source_worksheet_index),
      sourceRowNumber:
        row.source_row_number == null ? null : Number(row.source_row_number),
      productName: row.product_name,
      description: row.description,
      quantity: Number(row.quantity),
      countryOfOrigin: row.country_of_origin,
      unitPrice: Number(row.unit_price),
      htsCode: row.hts_code,
      documentHtsCode: row.document_hts_code,
      sourceTariffCode: row.source_tariff_code,
      importedSnapshotJson: row.imported_snapshot_json,
    }));
  }

  const rows = await database
    .select()
    .from(products)
    .where(
      and(
        eq(products.shipmentId, shipmentId),
        eq(products.sourceDocumentId, documentId),
        isNotNull(products.sourceDocumentId),
      ),
    );

  return rows.map((row) => ({
    id: row.id,
    sourceDocumentId: row.sourceDocumentId,
    sourceExtractionId: row.sourceExtractionId,
    sourceWorksheetIndex: row.sourceWorksheetIndex ?? null,
    sourceRowNumber: row.sourceRowNumber ?? null,
    productName: row.productName,
    description: row.description,
    quantity: Number(row.quantity),
    countryOfOrigin: row.countryOfOrigin,
    unitPrice: Number(row.unitPrice),
    htsCode: row.htsCode,
    documentHtsCode: row.documentHtsCode ?? null,
    sourceTariffCode: row.sourceTariffCode ?? null,
    importedSnapshotJson: row.importedSnapshotJson ?? null,
  }));
}

export function productSnapshot(input: {
  productName: string | null;
  description: string;
  quantity: number;
  countryOfOrigin: string;
  unitPrice: number;
}): string {
  return JSON.stringify({
    productName: input.productName,
    description: input.description,
    quantity: input.quantity,
    countryOfOrigin: input.countryOfOrigin,
    unitPrice: input.unitPrice,
  });
}

export function wasManuallyCorrected(existing: ExistingSourceProduct): boolean {
  if (!existing.importedSnapshotJson) return false;
  const current = productSnapshot({
    productName: existing.productName,
    description: existing.description,
    quantity: existing.quantity,
    countryOfOrigin: existing.countryOfOrigin,
    unitPrice: existing.unitPrice,
  });
  return current !== existing.importedSnapshotJson;
}

export async function updateSourceProductFromImport(
  database: Database,
  productId: string,
  patch: {
    productName: string | null;
    description: string;
    quantity: number;
    countryOfOrigin: string;
    unitPrice: number;
    documentHtsCode: string | null;
    sourceTariffCode: string | null;
    documentHtsLookup?: string | null;
    importedSnapshotJson: string;
    updatedAt: Date;
  },
) {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    await pool.query(
      `UPDATE products
       SET product_name = $2,
           description = $3,
           quantity = $4,
           country_of_origin = $5,
           unit_price = $6,
           document_hts_code = $7,
           source_tariff_code = $8,
           document_hts_lookup = $9,
           imported_snapshot_json = $10,
           updated_at = $11
       WHERE id = $1`,
      [
        productId,
        patch.productName,
        patch.description,
        patch.quantity,
        patch.countryOfOrigin,
        patch.unitPrice,
        patch.documentHtsCode,
        patch.sourceTariffCode,
        patch.documentHtsLookup ?? null,
        patch.importedSnapshotJson,
        patch.updatedAt.getTime(),
      ],
    );
    return;
  }

  await database
    .update(products)
    .set({
      productName: patch.productName,
      description: patch.description,
      quantity: patch.quantity,
      countryOfOrigin: patch.countryOfOrigin,
      unitPrice: patch.unitPrice,
      documentHtsCode: patch.documentHtsCode,
      sourceTariffCode: patch.sourceTariffCode,
      documentHtsLookup: patch.documentHtsLookup ?? null,
      importedSnapshotJson: patch.importedSnapshotJson,
      updatedAt: patch.updatedAt,
    })
    .where(eq(products.id, productId));
}
