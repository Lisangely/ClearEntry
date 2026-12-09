import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { correctCustomsProductName } from "./customs-product-list";
import {
  parseTdSynnexExportRow,
  recognizeProductTable,
} from "./table-recognize";
import { extractPackingListFromPdf } from "./pdf-packing-list";
import { structureFromOcrText } from "../providers/structure-from-ocr-text";
import { recoverMissingScheduleRows } from "./missing-schedule-rows";

describe("TD Synnex full product descriptions (CCP-55)", () => {
  it("keeps full document product names instead of Liquidation catalog synonyms", () => {
    expect(correctCustomsProductName("LED Monitor")).toBe("LED Monitor");
    expect(correctCustomsProductName("RACK MOUNT")).toBe("RACK MOUNT");
    expect(correctCustomsProductName("PRINTER TRAY")).toBe("PRINTER TRAY");
    expect(correctCustomsProductName("Cable Kit")).toBe("Cable Kit");
    expect(correctCustomsProductName("PRINTING PAPER")).toBe("PRINTING PAPER");
    expect(correctCustomsProductName("TABLET COVER")).toBe("TABLET COVER");
    // Single-token OCR garbage may still recover to catalog names.
    expect(correctCustomsProductName("fwonmor")).toBe("MONITOR");
  });

  it("parses space-separated TD Synnex rows with full names and Germany COO", () => {
    const rows = [
      "1 LED Monitor 120.00 $ CN 8524.91.1000",
      "2 RACK MOUNT 24.00 $ CN 8473.30.5100",
      "1 PRINTER TRAY 60.00 $ CN 8443.99.2050",
      "1 Cable Kit 3.00 $ CN 8544.11.0050",
      "4 PRINTING PAPER 14.40 $ CN 4810.22.5044",
      "5 PRINTING PAPER 165.00 $ Germany 4810.22.5044",
    ];
    const parsed = rows.map((row, index) =>
      parseTdSynnexExportRow(row, { pageNumber: 1, lineIndex: index }),
    );
    expect(parsed.every(Boolean)).toBe(true);
    expect(parsed[0]?.description).toBe("LED Monitor");
    expect(parsed[1]?.description).toBe("RACK MOUNT");
    expect(parsed[2]?.description).toBe("PRINTER TRAY");
    expect(parsed[3]?.description).toBe("Cable Kit");
    expect(parsed[4]?.description).toBe("PRINTING PAPER");
    expect(parsed[4]?.countryOfOrigin).toBe("CN");
    expect(parsed[5]?.description).toBe("PRINTING PAPER");
    expect(parsed[5]?.quantity).toBe(5);
    expect(parsed[5]?.countryOfOrigin).toBe("Germany");
  });

  it("does not seed MONITOR/PRINTER/TABLET ghosts from longer product phrases", () => {
    const text = `
1 LED Monitor 120.00 $ CN 8524.91.1000
1 PRINTER TRAY 60.00 $ CN 8443.99.2050
11 TABLET COVER 149.93 $ CN 3926.90.9985
`;
    const lines = recognizeProductTable({
      text,
      mode: "packing_list",
    }).lines;
    const recovery = recoverMissingScheduleRows({
      text,
      lines,
      seedIncompleteRows: true,
    });
    expect(
      recovery.lines.some((line) =>
        /^(MONITOR|PRINTER|TABLET)$/i.test(line.description ?? ""),
      ),
    ).toBe(false);
  });

  it("still seeds LAPTOP/DESKTOP from garbled Liquidation OCR mentions", () => {
    const text = `
| 3 DOCKING STATION, | $190.00] VN | 8473.30.2000 |
garbled LAPTOP line without money
DESKTOP mention only
`.trim();
    const lines = recognizeProductTable({
      text,
      mode: "packing_list",
      extractionMethod: "local_ocr",
    }).lines;
    const recovery = recoverMissingScheduleRows({
      text,
      lines,
      seedIncompleteRows: true,
    });
    expect(
      recovery.lines.some((line) =>
        /LAPTOP/i.test(line.productName ?? line.description ?? ""),
      ),
    ).toBe(true);
    expect(
      recovery.lines.some((line) =>
        /DESKTOP/i.test(line.productName ?? line.description ?? ""),
      ),
    ).toBe(true);
  });

  it("structures the live TD Synnex PDF with full names and both PRINTING PAPER rows", async () => {
    const path =
      "/cursor/stores/self/uploads/1stBatch_TDSynnex_Oct26_ExportCopy_111826_3.pdf";
    const tmpPath = "/tmp/tdsynnex.pdf";
    const fixture = fs.existsSync(path)
      ? path
      : fs.existsSync(tmpPath)
        ? tmpPath
        : null;
    if (!fixture) return;
    const buffer = fs.readFileSync(fixture);
    const extracted = await extractPackingListFromPdf(buffer);
    expect(extracted.packingList.lines.length).toBeGreaterThanOrEqual(34);
    expect(
      extracted.packingList.lines.filter((line) =>
        /PRINTING PAPER/i.test(line.description ?? ""),
      ),
    ).toHaveLength(2);

    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: buffer });
    let fullText = "";
    try {
      fullText = String((await parser.getText()).text ?? "");
    } finally {
      await parser.destroy();
    }

    const structured = structureFromOcrText({
      combinedText: fullText,
      documentType: "packing_list",
      originalFilename: "1stBatch_TDSynnex_Oct26_ExportCopy_111826_3.pdf",
      format: "pdf",
    });
    const lines = structured.packingList?.lines ?? [];
    expect(lines.length).toBeGreaterThanOrEqual(34);
    expect(
      lines.some((line) =>
        /^(MONITOR|WALL MOUNT|PRINTER|TABLET)$/i.test(line.description ?? ""),
      ),
    ).toBe(false);
    expect(
      lines.filter((line) => /LED Monitor/i.test(line.description ?? "")),
    ).toHaveLength(3);
    expect(
      lines.filter((line) => /PRINTER TRAY/i.test(line.description ?? "")),
    ).toHaveLength(2);
    expect(
      lines.find((line) => /RACK MOUNT/i.test(line.description ?? "")),
    ).toBeTruthy();
    expect(
      lines.find((line) => /Cable Kit/i.test(line.description ?? "")),
    ).toBeTruthy();
    const paper = lines.filter((line) =>
      /PRINTING PAPER/i.test(line.description ?? ""),
    );
    expect(paper).toHaveLength(2);
    expect(
      paper.some((line) => line.quantity === 4 && line.countryOfOrigin === "CN"),
    ).toBe(true);
    expect(
      paper.some(
        (line) =>
          line.quantity === 5 && /germany/i.test(line.countryOfOrigin ?? ""),
      ),
    ).toBe(true);
  });
});
