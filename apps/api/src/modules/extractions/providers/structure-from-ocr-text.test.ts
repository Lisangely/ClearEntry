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
});