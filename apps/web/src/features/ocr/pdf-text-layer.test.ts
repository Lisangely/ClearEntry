import { describe, expect, it } from "vitest";
import {
  reconstructPdfTextFromItems,
  shouldPreferPdfTextLayer,
} from "./pdf-page-renderer";

describe("PDF text layer reconstruction", () => {
  it("inserts tabs across large horizontal gaps for bid-export rows", () => {
    const text = reconstructPdfTextFromItems([
      { str: "2", transform: [1, 0, 0, 1, 40, 700], width: 8 },
      { str: "MOUSE", transform: [1, 0, 0, 1, 80, 700], width: 40 },
      { str: "72.00", transform: [1, 0, 0, 1, 220, 700], width: 30 },
      { str: "$", transform: [1, 0, 0, 1, 270, 700], width: 8 },
      { str: "CN", transform: [1, 0, 0, 1, 320, 700], width: 16 },
      { str: "8471.60.9050", transform: [1, 0, 0, 1, 380, 700], width: 70 },
    ]);
    expect(text).toContain("MOUSE");
    expect(text.split("\t").length).toBeGreaterThanOrEqual(4);
    expect(text).toMatch(/8471\.60\.9050/);
  });

  it("prefers digital TD Synnex text over Tesseract", () => {
    const sample = `RCVD.
QTY. Product\tExt.Bid US$$\tCOO\tTariff Code
2\tMOUSE\t72.00\t$\tCN\t8471.60.9050
571\tAC ADAPTER\t933.00\t$\tCN\t9019.10.2035`;
    expect(shouldPreferPdfTextLayer(sample)).toBe(true);
  });

  it("does not prefer empty scanned OCR text layers", () => {
    expect(shouldPreferPdfTextLayer("")).toBe(false);
    expect(shouldPreferPdfTextLayer("Page 1")).toBe(false);
  });
});
