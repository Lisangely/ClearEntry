import { describe, expect, it } from "vitest";
import {
  assignManualMappingSchema,
  isAssignableInvoiceField,
  parseLineFieldPath,
  regionOcrRequestSchema,
} from "@clearentry/shared";

describe("manual mapping schemas", () => {
  it("accepts invoice field assignments", () => {
    const parsed = assignManualMappingSchema.safeParse({
      fieldPath: "invoiceNumber",
      selectedText: "INV-2026-001",
      sourcePage: 1,
      boundingBoxes: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.05 }],
      method: "ocr_text_selection",
    });
    expect(parsed.success).toBe(true);
    expect(isAssignableInvoiceField("invoiceNumber")).toBe(true);
    expect(isAssignableInvoiceField("password")).toBe(false);
  });

  it("requires lineItemId for product cell paths", () => {
    const parsed = assignManualMappingSchema.safeParse({
      fieldPath: "lines.line-1.quantity",
      selectedText: "12",
      sourcePage: 1,
      boundingBoxes: [],
      method: "region_selection",
    });
    expect(parsed.success).toBe(false);
  });

  it("parses stable line field paths", () => {
    expect(parseLineFieldPath("lines.abc.quantity")).toEqual({
      lineItemId: "abc",
      cell: "quantity",
    });
    expect(parseLineFieldPath("invoiceNumber")).toEqual({});
  });

  it("accepts packing list header and line assignments", () => {
    const header = assignManualMappingSchema.safeParse({
      fieldPath: "packingListNumber",
      selectedText: "PL-100",
      sourcePage: 1,
      boundingBoxes: [{ x: 0.1, y: 0.2, width: 0.15, height: 0.04 }],
      method: "ocr_text_selection",
    });
    expect(header.success).toBe(true);

    const line = assignManualMappingSchema.safeParse({
      fieldPath: "lines.line-9.packages",
      lineItemId: "line-9",
      selectedText: "4",
      correctedValue: 4,
      sourcePage: 2,
      boundingBoxes: [],
      method: "region_selection",
    });
    expect(line.success).toBe(true);
  });

  it("validates region OCR requests without file paths", () => {
    const parsed = regionOcrRequestSchema.safeParse({
      pageNumber: 1,
      boundingBox: { x: 0.2, y: 0.3, width: 0.1, height: 0.05 },
    });
    expect(parsed.success).toBe(true);
    expect(
      regionOcrRequestSchema.safeParse({
        pageNumber: 1,
        boundingBox: { x: 0, y: 0, width: 1, height: 1 },
        filePath: "C:/secret.pdf",
      }).success,
    ).toBe(true);
    // Extra keys are stripped by Zod object parsing defaults — no path accepted.
    const withExtra = regionOcrRequestSchema.parse({
      pageNumber: 2,
      boundingBox: { x: 0, y: 0, width: 0.5, height: 0.5 },
      filePath: "C:/secret.pdf",
    });
    expect(
      "filePath" in (withExtra as unknown as Record<string, unknown>),
    ).toBe(false);
  });
});
