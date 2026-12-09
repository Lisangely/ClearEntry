import { describe, expect, it } from "vitest";
import { recoverMissingScheduleRows } from "./missing-schedule-rows";
import { recognizeProductTable } from "./table-recognize";

const PARTIAL_OCR = `
| 3 DOCKING STATION, | $190.00] VN | 8473.30.2000 |
PS HARDDRIVE | S1,350.00] PH | 8471.70.4065 |
1 PRINTER $70.00] MX | 8443.31.0000 | 2 |
pts 880.00] VN] 8471.60.4000 |
1 LAPTOP $320.00] CN | 8471.30.0100 |
1 DESKTOP $280.00] MX | 8471.41.0150 |
`.trim();

describe("recoverMissingScheduleRows", () => {
  it("flags catalog mentions that were not reconstructed and seeds incomplete rows", () => {
    const table = recognizeProductTable({
      text: `
| 3 DOCKING STATION, | $190.00] VN | 8473.30.2000 |
PS HARDDRIVE | S1,350.00] PH | 8471.70.4065 |
`.trim(),
      mode: "packing_list",
      extractionMethod: "local_ocr",
    });

    // OCR still mentions LAPTOP / PRINTER / STYLUS / DESKTOP even though parser missed them.
    const result = recoverMissingScheduleRows({
      text: PARTIAL_OCR,
      lines: table.lines,
      seedIncompleteRows: true,
    });

    expect(result.missingCatalogNames.length).toBeGreaterThanOrEqual(2);
    expect(
      result.warnings.some((warning) => warning.code === "missing_schedule_rows"),
    ).toBe(true);
    expect(result.seededCount).toBeGreaterThanOrEqual(2);
    expect(
      result.lines.some((line) => line.productName === "LAPTOP"),
    ).toBe(true);
    expect(
      result.lines.some((line) => line.productName === "STYLUS"),
    ).toBe(true);
    // Seeded rows stay needs_review — no invented HTS.
    const stylus = result.lines.find((line) => line.productName === "STYLUS");
    expect(stylus?.reviewStatus).toBe("needs_review");
    expect(stylus?.documentHtsCode ?? null).toBeNull();
  });

  it("emits incomplete_table_rows when money tokens exceed line count", () => {
    const result = recoverMissingScheduleRows({
      text: `
$190.00 $1350.00 $900.00 $120.00 $320.00 $90.00 $700.00
DOCKING STATION
`.trim(),
      lines: [
        {
          lineKey: "line-1",
          sku: null,
          description: "DOCKING STATION",
          productName: "DOCKING STATION",
          quantity: 3,
          unitOfMeasure: null,
          unitPrice: null,
          lineTotal: 190,
          countryOfOrigin: "VN",
          documentHtsCode: "8473.30.2000",
          selected: true,
        },
      ],
      seedIncompleteRows: false,
    });
    expect(
      result.warnings.some((warning) => warning.code === "incomplete_table_rows"),
    ).toBe(true);
  });
});
