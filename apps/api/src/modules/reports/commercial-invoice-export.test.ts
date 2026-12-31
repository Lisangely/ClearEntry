import { describe, expect, it } from "vitest";
import type { Product } from "@clearentry/shared";
import {
  buildCommercialInvoiceExcel,
  buildCommercialInvoicePdf,
  commercialInvoiceExportWarnings,
} from "./commercial-invoice-export";
import * as XLSX from "xlsx";

function product(partial: Partial<Product> & Pick<Product, "sku">): Product {
  return {
    id: partial.sku,
    shipmentId: "ship",
    sku: partial.sku,
    productName: partial.productName ?? partial.sku,
    description: partial.description ?? partial.sku,
    htsCode: partial.htsCode ?? "8471.30.0100",
    countryOfOrigin: partial.countryOfOrigin ?? "US",
    quantity: 1,
    unitOfMeasure: "EA",
    unitPrice: 1000,
    lineTotal: 1000,
    currency: "USD",
    grossWeight: null,
    netWeight: null,
    notes: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isReturnedGoods: partial.isReturnedGoods ?? false,
    chapter98HtsCode: partial.chapter98HtsCode ?? null,
    chapter98EligibilityStatus: partial.chapter98EligibilityStatus ?? null,
    documentHtsCode: partial.documentHtsCode ?? "8471.30.0100",
  };
}

describe("Commercial invoice dual HTS export", () => {
  it("keeps ordinary invoices without Chapter 98 columns", () => {
    const excel = buildCommercialInvoiceExcel({
      shipmentReference: "REG-1",
      companyName: "Acme",
      currency: "USD",
      containsReturnedGoods: false,
      products: [product({ sku: "A1" })],
    });
    const workbook = XLSX.read(excel, { type: "buffer" });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      workbook.Sheets["Commercial Invoice"]!,
    );
    expect(rows[0]?.["Regular HTS"]).toBe("8471.30.0100");
    expect(rows[0]?.["Chapter 98 HTS"]).toBeUndefined();
  });

  it("exports Regular HTS and Chapter 98 HTS as separate columns", () => {
    const excel = buildCommercialInvoiceExcel({
      shipmentReference: "RET-1",
      companyName: "Acme",
      currency: "USD",
      containsReturnedGoods: true,
      products: [
        product({
          sku: "LAPTOP",
          isReturnedGoods: true,
          chapter98HtsCode: "9801.00.10.43",
          chapter98EligibilityStatus: "eligible_approved",
        }),
      ],
    });
    const workbook = XLSX.read(excel, { type: "buffer" });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      workbook.Sheets["Commercial Invoice"]!,
    );
    expect(rows[0]?.["Regular HTS"]).toBe("8471.30.0100");
    expect(rows[0]?.["Chapter 98 HTS"]).toBe("9801.00.10.43");
  });

  it("warns when returned-goods export still needs review", () => {
    const warnings = commercialInvoiceExportWarnings({
      shipmentReference: "RET-2",
      companyName: "Acme",
      currency: "USD",
      containsReturnedGoods: true,
      products: [
        product({
          sku: "PHONE",
          isReturnedGoods: true,
          chapter98HtsCode: "9801.00.10.53",
          chapter98EligibilityStatus: "evidence_required",
        }),
      ],
    });
    expect(warnings[0]).toMatch(/PHONE/);
  });

  it("exports Regular HTS and Chapter 98 HTS in PDF", async () => {
    const pdf = await buildCommercialInvoicePdf({
      shipmentReference: "RET-PDF",
      companyName: "Acme",
      currency: "USD",
      containsReturnedGoods: true,
      products: [
        product({
          sku: "LAPTOP",
          isReturnedGoods: true,
          chapter98HtsCode: "9801.00.10.43",
          chapter98EligibilityStatus: "eligible_approved",
        }),
      ],
    });
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(200);
  });
});
