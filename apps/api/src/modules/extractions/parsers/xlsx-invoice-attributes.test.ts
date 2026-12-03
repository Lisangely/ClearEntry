import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  classificationAttributesFromExtractedLine,
  inferMaterialFromDocumentText,
  productDescriptionFromExtractedLine,
} from "@clearentry/shared";
import { extractInvoiceFromWorkbook } from "./xlsx-invoice";
import { mapHeaderIndexes } from "./tabular-invoice";

const storeSample = path.resolve(
  "C:/Users/lisan/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-e8ada9a2-c032-493a-81ff-41e422241ac0/files/internal/Commercial_Invoice_CC55981.xlsx",
);
const localSample = "C:/Users/lisan/Downloads/Commercial_Invoice_CC55981.xlsx";
const storageSample = path.resolve(
  "../../storage/documents/shipments/0719650e-4c5b-4e6c-81fa-3ebd71765851/af33c008-5baf-40ae-a1bf-5ad8321faea9.xlsx",
);

function resolveSample() {
  for (const candidate of [storeSample, localSample, storageSample]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

describe("commercial invoice document attributes", () => {
  it("maps flexible aliases without inventing columns", () => {
    const indexes = mapHeaderIndexes([
      "11. Number of Boxes",
      "12. Specification of commodities (kind of packages, marks and numbers, general description and characteristics, i.e., grade, quality)",
      "13. Quantity (state unit)",
      "Contents",
      "Unit Price",
      "Total Price",
      "Product Name",
      "Country of Origin",
      "USMC Compliant",
      "Product Code",
      "HS Tariff",
      "Unit Weight",
      "Total Weight (LBS)",
    ]);

    expect(indexes.commoditySpecification).toBe(1);
    expect(indexes.description).toBe(1);
    expect(indexes.quantity).toBe(2);
    expect(indexes.unitPrice).toBe(4);
    expect(indexes.productName).toBe(6);
    expect(indexes.countryOfOrigin).toBe(7);
    expect(indexes.sku).toBe(9);
    expect(indexes.documentHtsCode).toBe(10);
    expect(indexes.unitWeight).toBe(11);
    expect(indexes.unitOfMeasure).toBeUndefined();
  });

  it("extracts product name, commodity spec, and unit weight from CC55981", () => {
    const sample = resolveSample();
    if (!sample) return;

    const parsed = extractInvoiceFromWorkbook(fs.readFileSync(sample));
    const first = parsed.invoice.lines.find((line) => line.sku === "Jset057");
    expect(first).toBeTruthy();
    expect(first?.commoditySpecification).toMatch(/Stainless Steel Lock Pick/i);
    expect(first?.productName).toMatch(/Tuxedo/i);
    expect(first?.unitWeight).toMatch(/2\.4\s*oz/i);
    expect(first?.documentHtsCode).toMatch(/^8205/);
    expect(first?.description).toMatch(/Stainless Steel Lock Pick/i);

    const attrs = classificationAttributesFromExtractedLine(first!);
    expect(attrs.productType).toMatch(/Tuxedo/i);
    expect(attrs.technicalSpecs).toMatch(/Nylon Case/i);
    expect(attrs.weight).toMatch(/2\.4/i);
    expect(attrs.material).toBe("stainless steel");
    expect(attrs.notes).toMatch(/Document HS Tariff/i);
    expect(productDescriptionFromExtractedLine(first!)).toMatch(/Lock Pick/i);
  });

  it("does not invent material when text lacks material cues", () => {
    expect(inferMaterialFromDocumentText("Assorted widgets")).toBeNull();
    expect(inferMaterialFromDocumentText("Stainless Steel pick")).toBe(
      "stainless steel",
    );
  });
});
