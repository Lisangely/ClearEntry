import { describe, expect, it } from "vitest";
import {
  combineBrowserOcrText,
  structureFromOcrText,
} from "./structure-from-ocr-text";

const PACKING_TEXT = `
Packing List Number: PL-9001
Packing List Date: 2026-03-01
Shipper: Acme Export Co
Consignee: ClearEntry Imports
Shipment Reference: SHP-44
Total Packages: 12
Gross Weight: 240.5
Net Weight: 220.0
SKU Description Qty UOM Cartons
A1 Widget 10 EA 2
`.trim();

const LIQUIDATION_SPARSE_OCR = `
| 3 |DOCKINGSTATION | $190.00] VN | 8473302000 | |
| 5 |HaRDDRVE 00 | $1350.00] PH | 8471704065 | |
1 JKevBoaRb 0000 | = $12000] CN | 8471602000 | |
| 1 Jwaiemount 00 | 515000] CN | 8302500000 | |
`.trim();

describe("structureFromOcrText", () => {
  it("structures packing list text from browser OCR pages", () => {
    const pages = [
      {
        pageNumber: 1,
        text: PACKING_TEXT,
        status: "completed" as const,
      },
    ];
    const combined = combineBrowserOcrText(pages);
    const result = structureFromOcrText({
      combinedText: combined,
      documentType: "packing_list",
      originalFilename: "packing-list.pdf",
      ocrPages: pages,
      format: "pdf",
    });

    expect(result.provider).toBe("browser_ocr");
    expect(result.status).toBe("ready_for_review");
    expect(result.packingList?.packingListNumber).toBe("PL-9001");
    expect(result.packingList?.supplier).toBe("Acme Export Co");
    expect(result.packingList?.lines.length).toBeGreaterThan(0);
    expect(result.ocrPages?.[0]?.text).toContain("PL-9001");
  });

  it("opens Liquidation browser OCR for review with recovered rows", () => {
    const result = structureFromOcrText({
      combinedText: LIQUIDATION_SPARSE_OCR,
      documentType: "packing_list",
      originalFilename: "Liquidation_Feb25_Mar26_Export_Copy_Sent.pdf",
      format: "pdf",
    });
    expect(result.status).toBe("ready_for_review");
    expect(result.extractionKind).toBe("customs_product_list");
    expect(result.packingList?.lines.length).toBeGreaterThanOrEqual(3);
    expect(result.packingList?.supplier).toMatch(/liquidation/i);
    expect(result.packingList?.consignee).toBe("Export");
    expect(result.errors).toEqual([]);
  });

  it("soft-fails table misses to ready_for_review when OCR text exists", () => {
    const result = structureFromOcrText({
      combinedText: "Scanned page with no recoverable product rows",
      documentType: "packing_list",
      originalFilename: "Liquidation_export.pdf",
      format: "pdf",
    });
    expect(result.status).toBe("ready_for_review");
    expect(result.errors).toEqual([]);
    expect(result.rawTextExcerpt).toContain("Scanned page");
    expect(
      result.warnings.some((warning) => warning.code === "table_not_detected"),
    ).toBe(true);
  });
});