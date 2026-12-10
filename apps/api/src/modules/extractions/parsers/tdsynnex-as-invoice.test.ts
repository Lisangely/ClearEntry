import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  recognizeProductTable,
  shouldUsePackingBidExportParsers,
} from "./table-recognize";
import { extractInvoiceFromPdf, extractInvoiceFromPdfText } from "./pdf-invoice";
import { structureFromOcrText } from "../providers/structure-from-ocr-text";
import {
  invoiceLinesFromResult,
  shouldFallbackToEmbeddedPdfText,
  structureFromEmbeddedPdfBuffer,
} from "../providers/browser-ocr-pdf-fallback";
import type { ExtractionProviderResult } from "../providers/types";
import { emptyInvoiceResult, emptyPackingList } from "../providers/types";

const SAMPLE = `TD 1ST BATCH OCT,26
RCVD.
QTY. Product \tExt.Bid US$$ \tCOO \tTariff Code
2 \tMOUSE \t72.00\t$ \tCN \t8471.60.9050
571 \tAC ADAPTER \t933.00\t$ \tCN \t9019.10.2035
17 \tCABLE \t200.40\t$ \tCN \t8544.11.0050
1 \tDOCKING STATION \t12.00\t$ \tCN \t8473.30.2000
9 \tDUMMY PHONE \t810.00\t$ \tVN \t9023.00.0000
1 \tLED Monitor \t120.00\t$ \tCN \t8524.91.1000
8,795.33\t$
`;

const FIXTURE =
  "/cursor/stores/self/uploads/1stBatch_TDSynnex_Oct26_ExportCopy_111826_3.pdf";

describe("TD Synnex packing PDF uploaded as commercial_invoice", () => {
  it("detects packing bid columns for invoice mode", () => {
    expect(shouldUsePackingBidExportParsers("invoice", SAMPLE)).toBe(true);
    expect(
      shouldUsePackingBidExportParsers(
        "invoice",
        "Invoice Number: INV-1\nQty Description Unit Price",
      ),
    ).toBe(false);
  });

  it("reuses TD Synnex parsers in invoice mode when packing columns present", () => {
    const table = recognizeProductTable({
      text: SAMPLE,
      mode: "invoice",
    });
    expect(table.lines.length).toBeGreaterThanOrEqual(5);
    const mouse = table.lines.find((line) =>
      /mouse/i.test(line.description ?? ""),
    );
    expect(mouse?.quantity).toBe(2);
    expect(mouse?.lineTotal).toBe(72);
    expect(mouse?.countryOfOrigin).toBe("CN");
    expect(mouse?.documentHtsCode).toBe("8471.60.9050");
    const monitor = table.lines.find((line) =>
      /led monitor/i.test(line.description ?? ""),
    );
    expect(monitor?.documentHtsCode).toBe("8524.91.1000");
  });

  it("extractInvoiceFromPdfText returns product lines for TD Synnex sample", () => {
    const parsed = extractInvoiceFromPdfText(SAMPLE);
    expect(parsed.invoice.lines.length).toBeGreaterThanOrEqual(5);
    expect(parsed.missingFields).not.toContain("lines");
    expect(parsed.invoice.lines[0]?.description).toMatch(/mouse/i);
    expect(parsed.invoice.lines[0]?.quantity).toBe(2);
    expect(parsed.invoice.lines[0]?.lineTotal).toBe(72);
    expect(parsed.invoice.lines[0]?.unitPrice).toBe(36);
    expect(parsed.invoice.lines[0]?.countryOfOrigin).toBe("CN");
    expect(parsed.invoice.lines[0]?.documentHtsCode).toBe("8471.60.9050");
    expect(parsed.invoice.currency).toBe("USD");
    // Invoice number / supplier may stay missing on packing-as-invoice uploads.
    expect(parsed.invoice.invoiceNumber).toBeNull();
    expect(
      parsed.warnings.some(
        (warning) => warning.code === "packing_columns_on_invoice",
      ),
    ).toBe(true);
  });

  it("extracts product lines from the live TD Synnex PDF as commercial_invoice", async () => {
    if (!fs.existsSync(FIXTURE)) return;
    const buffer = fs.readFileSync(FIXTURE);
    const parsed = await extractInvoiceFromPdf(buffer);
    expect(parsed.invoice.lines.length).toBeGreaterThanOrEqual(30);
    expect(
      parsed.invoice.lines.every((line) =>
        Boolean(line.description?.match(/[A-Za-z]/)),
      ),
    ).toBe(true);
    const mouse = parsed.invoice.lines.find((line) =>
      /mouse/i.test(line.description ?? ""),
    );
    expect(mouse?.quantity).toBe(2);
    expect(mouse?.documentHtsCode).toBe("8471.60.9050");
    expect(mouse?.countryOfOrigin).toBe("CN");
  });

  it("structureFromOcrText keeps TD Synnex commercial_invoice on invoice lines", () => {
    const result = structureFromOcrText({
      combinedText: SAMPLE,
      documentType: "commercial_invoice",
      originalFilename: "1stBatch_TDSynnex_Oct26_ExportCopy_111826_3.pdf",
      format: "pdf",
    });
    // Invoice Review reads invoice.lines — do not reclassify to customs.
    expect(result.extractionKind).toBe("commercial_invoice");
    expect(result.invoice.lines.length).toBeGreaterThanOrEqual(5);
    expect(result.invoice.lines[0]?.description).toMatch(/mouse/i);
    expect(
      result.warnings.some(
        (warning) => warning.code === "packing_columns_on_invoice",
      ),
    ).toBe(true);
  });

  it("flags empty commercial_invoice PDF results for embedded fallback", () => {
    const result: ExtractionProviderResult = {
      provider: "browser_ocr",
      format: "pdf",
      status: "ready_for_review",
      extractionKind: "commercial_invoice",
      invoice: emptyInvoiceResult(),
      packingList: null,
      transport: null,
      warnings: [],
      errors: [],
      missingFields: ["lines"],
      rawTextExcerpt: "RCVD QTY",
      textExtractionMethod: "local_ocr",
    };
    expect(invoiceLinesFromResult(result)).toBe(0);
    expect(shouldFallbackToEmbeddedPdfText(result, "application/pdf")).toBe(
      true,
    );
    expect(shouldFallbackToEmbeddedPdfText(result, "image/png")).toBe(false);
  });

  it("recovers TD Synnex invoice lines from embedded PDF when OCR empty", async () => {
    if (!fs.existsSync(FIXTURE)) return;
    const buffer = fs.readFileSync(FIXTURE);
    const browserResult: ExtractionProviderResult = {
      provider: "browser_ocr",
      format: "pdf",
      status: "failed",
      extractionKind: "commercial_invoice",
      invoice: emptyInvoiceResult(),
      packingList: emptyPackingList(),
      transport: null,
      warnings: [],
      errors: [{ code: "table_not_detected", message: "empty" }],
      missingFields: ["lines"],
      rawTextExcerpt: null,
      textExtractionMethod: "local_ocr",
    };
    const recovered = await structureFromEmbeddedPdfBuffer({
      buffer,
      documentType: "commercial_invoice",
      originalFilename: "1stBatch_TDSynnex_Oct26_ExportCopy_111826_3.pdf",
      browserResult,
    });
    expect(recovered.extractionKind).toBe("commercial_invoice");
    expect(recovered.invoice.lines.length).toBeGreaterThanOrEqual(30);
    expect(recovered.invoice.lines[0]?.description).toMatch(/mouse/i);
    expect(recovered.textExtractionMethod).toBe("pdf_text");
  });
});
