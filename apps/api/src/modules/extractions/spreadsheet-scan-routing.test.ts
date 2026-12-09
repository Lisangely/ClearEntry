import { describe, expect, it } from "vitest";
import { isSpreadsheetDocument } from "./spreadsheet-document";

describe("isSpreadsheetDocument", () => {
  it("detects xlsx by mime and extension", () => {
    expect(
      isSpreadsheetDocument({
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        originalFilename: "Liquidation_SEPT26_EXPORT_COPY_SENT_1 (1).xlsx",
      }),
    ).toBe(true);
    expect(
      isSpreadsheetDocument({
        mimeType: "application/octet-stream",
        originalFilename: "packing-list.XLSX",
      }),
    ).toBe(true);
  });

  it("does not treat PDFs as spreadsheets", () => {
    expect(
      isSpreadsheetDocument({
        mimeType: "application/pdf",
        originalFilename: "Liquidation_Feb25_Mar26_Export_Copy_Sent.pdf",
      }),
    ).toBe(false);
  });
});
