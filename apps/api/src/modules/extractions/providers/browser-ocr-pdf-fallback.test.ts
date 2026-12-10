import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  packingLinesFromResult,
  shouldFallbackToEmbeddedPdfText,
  structureFromEmbeddedPdfBuffer,
} from "./browser-ocr-pdf-fallback";
import type { ExtractionProviderResult } from "./types";
import { emptyInvoiceResult, emptyPackingList } from "./types";

function emptyBrowserPackingResult(): ExtractionProviderResult {
  return {
    provider: "browser_ocr",
    format: "pdf",
    status: "ready_for_review",
    extractionKind: "packing_list",
    invoice: emptyInvoiceResult(),
    packingList: emptyPackingList(),
    transport: null,
    warnings: [
      {
        code: "table_not_detected",
        message: "No product table headers",
        severity: "warning",
      },
    ],
    errors: [],
    missingFields: [],
    rawTextExcerpt: "MOUSE",
    textExtractionMethod: "local_ocr",
  };
}

describe("browser OCR embedded PDF fallback", () => {
  it("flags empty packing PDF results for fallback", () => {
    const result = emptyBrowserPackingResult();
    expect(packingLinesFromResult(result)).toBe(0);
    expect(shouldFallbackToEmbeddedPdfText(result, "application/pdf")).toBe(
      true,
    );
    expect(shouldFallbackToEmbeddedPdfText(result, "image/png")).toBe(false);
  });

  it("does not fallback when packing lines already exist", () => {
    const result = emptyBrowserPackingResult();
    result.packingList = {
      ...emptyPackingList(),
      lines: [
        {
          sku: null,
          description: "MOUSE",
          quantity: 2,
          unitOfMeasure: null,
          countryOfOrigin: "CN",
          documentHtsCode: "8471.60.9050",
          lineTotal: 72,
          unitPrice: null,
          productName: null,
          sources: {},
        },
      ],
    };
    expect(shouldFallbackToEmbeddedPdfText(result, "application/pdf")).toBe(
      false,
    );
  });

  it("recovers TD Synnex packing lines from embedded PDF text when present", async () => {
    const path =
      "/cursor/stores/self/uploads/1stBatch_TDSynnex_Oct26_ExportCopy_111826_3.pdf";
    if (!fs.existsSync(path)) {
      const legacy = "/tmp/tdsynnex.pdf";
      if (!fs.existsSync(legacy)) return;
    }
    const buffer = fs.readFileSync(
      fs.existsSync(path) ? path : "/tmp/tdsynnex.pdf",
    );
    const recovered = await structureFromEmbeddedPdfBuffer({
      buffer,
      documentType: "packing_list",
      originalFilename: "1stBatch_TDSynnex_Oct26_ExportCopy_111826_3.pdf",
      browserResult: emptyBrowserPackingResult(),
    });
    expect(recovered.packingList?.lines.length ?? 0).toBeGreaterThanOrEqual(30);
    expect(recovered.packingList?.lines[0]?.description).toMatch(/mouse/i);
    expect(recovered.textExtractionMethod).toBe("pdf_text");
    expect(
      recovered.warnings.some((warning) =>
        /embedded PDF fallback/i.test(warning.message),
      ),
    ).toBe(true);
  });

  it("flags empty commercial_invoice PDF results for fallback", () => {
    const result: ExtractionProviderResult = {
      ...emptyBrowserPackingResult(),
      extractionKind: "commercial_invoice",
      packingList: null,
      missingFields: ["lines"],
    };
    expect(shouldFallbackToEmbeddedPdfText(result, "application/pdf")).toBe(
      true,
    );
  });
});
