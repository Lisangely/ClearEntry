import { eq } from "drizzle-orm";
import { lineTotalMinor, type ProductTotals } from "@clearentry/shared";
import type { Database } from "../../database/client";
import { isPostgresProvider } from "../../database/postgres/pool";
import { products, shipments } from "../../database/schema";
import { getShipmentProductTotalsPostgres } from "./products.postgres";

export async function getShipmentProductTotals(
  database: Database,
  shipmentId: string,
  currency?: string,
): Promise<ProductTotals> {
  if (isPostgresProvider()) {
    return getShipmentProductTotalsPostgres(shipmentId, currency);
  }

  let resolvedCurrency = currency;

  if (!resolvedCurrency) {
    const shipmentRows = await database
      .select({ currency: shipments.currency })
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .limit(1);
    resolvedCurrency = shipmentRows[0]?.currency ?? "USD";
  }

  const rows = await database
    .select({
      quantity: products.quantity,
      unitPrice: products.unitPrice,
    })
    .from(products)
    .where(eq(products.shipmentId, shipmentId));

  let totalQuantity = 0;
  let totalDeclaredValue = 0;

  for (const row of rows) {
    const quantity = Number(row.quantity);
    const unitPrice = Number(row.unitPrice);
    totalQuantity += quantity;
    totalDeclaredValue += lineTotalMinor(quantity, unitPrice);
  }

  return {
    productCount: rows.length,
    totalQuantity,
    totalDeclaredValue,
    currency: resolvedCurrency,
  };
}
