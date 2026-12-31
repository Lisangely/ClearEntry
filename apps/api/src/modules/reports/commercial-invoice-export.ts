import PDFDocument from "pdfkit";
import * as XLSX from "xlsx";
import type { Product } from "@clearentry/shared";
import { sanitizeSpreadsheetCell } from "./excel-export";

export interface CommercialInvoiceExportInput {
  shipmentReference: string;
  companyName: string;
  currency: string;
  containsReturnedGoods: boolean;
  products: Product[];
}

function regularHts(product: Product) {
  return (
    product.htsCode ||
    product.documentHtsCode ||
    product.sourceTariffCode ||
    ""
  );
}

function chapter98Display(product: Product) {
  if (!product.isReturnedGoods && !product.chapter98HtsCode) return "";
  if (
    product.chapter98EligibilityStatus === "eligible_approved" &&
    product.chapter98HtsCode
  ) {
    return product.chapter98HtsCode;
  }
  if (product.chapter98HtsCode) {
    return `${product.chapter98HtsCode} (pending review)`;
  }
  return "Pending Chapter 98 review";
}

export function commercialInvoiceExportWarnings(
  input: CommercialInvoiceExportInput,
): string[] {
  const warnings: string[] = [];
  const hasReturned =
    input.containsReturnedGoods ||
    input.products.some((product) => product.isReturnedGoods);
  if (!hasReturned) return warnings;
  for (const product of input.products) {
    if (!product.isReturnedGoods) continue;
    if (product.chapter98EligibilityStatus !== "eligible_approved") {
      warnings.push(
        `${product.sku}: Chapter 98 classification or eligibility is unresolved.`,
      );
    }
  }
  return warnings;
}

export function buildCommercialInvoiceExcel(
  input: CommercialInvoiceExportInput,
): Buffer {
  const dual = input.containsReturnedGoods || input.products.some((p) => p.isReturnedGoods);
  const rows = input.products.map((product) => {
    const base: Record<string, unknown> = {
      SKU: product.sku,
      Product: product.productName || product.description,
      Quantity: product.quantity,
      UnitPrice: product.unitPrice / 100,
      Origin: product.countryOfOrigin,
      "Regular HTS": regularHts(product),
    };
    if (dual) {
      base["Chapter 98 HTS"] = chapter98Display(product);
      base["Chapter 98 Status"] = product.chapter98EligibilityStatus ?? "";
    }
    const safe: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(base)) {
      safe[key] = sanitizeSpreadsheetCell(value);
    }
    return safe;
  });
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(
      rows.length > 0 ? rows : [{ Notice: "No products" }],
    ),
    "Commercial Invoice",
  );
  const warnings = commercialInvoiceExportWarnings(input);
  if (warnings.length > 0) {
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(warnings.map((warning) => ({ Warning: warning }))),
      "Review Warnings",
    );
  }
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

export async function buildCommercialInvoicePdf(
  input: CommercialInvoiceExportInput,
): Promise<Buffer> {
  const dual = input.containsReturnedGoods || input.products.some((p) => p.isReturnedGoods);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: "LETTER" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk as Buffer));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.fontSize(16).text("Commercial Invoice");
    doc.moveDown(0.4);
    doc.fontSize(10).text(`Shipment: ${input.shipmentReference}`);
    doc.text(`Company: ${input.companyName}`);
    doc.text(`Currency: ${input.currency}`);
    if (dual) {
      doc.text("Returned goods: Regular HTS and Chapter 98 HTS are reported separately.");
    }
    doc.moveDown();
    for (const product of input.products) {
      doc.fontSize(10).text(
        `${product.sku}  ${product.productName || product.description}`,
      );
      doc.fontSize(9).text(
        `Qty ${product.quantity}  Origin ${product.countryOfOrigin}  Regular HTS ${regularHts(product) || "—"}`,
      );
      if (dual && product.isReturnedGoods) {
        doc.text(`Chapter 98 HTS ${chapter98Display(product)}`);
        doc.text(
          `Eligibility ${product.chapter98EligibilityStatus ?? "needs_review"}`,
        );
      }
      doc.moveDown(0.4);
    }
    const warnings = commercialInvoiceExportWarnings(input);
    if (warnings.length > 0) {
      doc.moveDown();
      doc.fontSize(10).text("Unresolved required classifications:");
      for (const warning of warnings) doc.fontSize(9).text(`- ${warning}`);
    }
    doc.end();
  });
}
