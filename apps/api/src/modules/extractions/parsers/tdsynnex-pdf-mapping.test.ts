import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  parseTdSynnexExportRow,
  recognizeProductTable,
} from "./table-recognize";
import { extractPackingListFromPdfText } from "./pdf-packing-list";
import { expandCompoundHeaderCell, mapHeaderToColumn } from "./field-labels";

const SAMPLE = `TD 1ST BATCH OCT,26
RCVD.
QTY. Product \tExt.Bid US$$ \tCOO \tTariff Code
2 \tMOUSE \t72.00\t$ \tCN \t8471.60.9050
571 \tAC ADAPTER \t933.00\t$ \tCN \t9019.10.2035
17 \tCABLE \t200.40\t$ \tCN \t8544.11.0050
1 \tDOCKING STATION \t12.00\t$ \tCN \t8473.30.2000
9 \tDUMMY PHONE \t810.00\t$ \tVN \t9023.00.0000
8,795.33\t$
1 \tUPS \t5,255.00\t$ \tPH \t8504.40.6007
5,255.00\t$
`;

describe("TD Synnex PDF packing mapping", () => {
  it("maps QTY. Product compound header to quantity, not description", () => {
    expect(mapHeaderToColumn("QTY. Product")).toBe("quantity");
    expect(expandCompoundHeaderCell("QTY. Product")).toEqual([
      "QTY.",
      "Product",
    ]);
  });

  it("parses a single tab-separated bid export row", () => {
    const line = parseTdSynnexExportRow(
      "2 \tMOUSE \t72.00\t$ \tCN \t8471.60.9050",
      { pageNumber: 1, lineIndex: 0 },
    );
    expect(line?.description).toBe("MOUSE");
    expect(line?.quantity).toBe(2);
    expect(line?.countryOfOrigin).toBe("CN");
    expect(line?.documentHtsCode).toBe("8471.60.9050");
    expect(line?.lineTotal).toBe(72);
  });

  it("reconstructs product names instead of numeric ghost descriptions", () => {
    const table = recognizeProductTable({
      text: SAMPLE,
      mode: "packing_list",
    });
    expect(table.lines.length).toBeGreaterThanOrEqual(5);
    expect(
      table.lines.every(
        (line) => !/^\d+$/.test(line.description?.trim() ?? ""),
      ),
    ).toBe(true);
    const mouse = table.lines.find((line) =>
      /mouse/i.test(line.description ?? ""),
    );
    expect(mouse?.quantity).toBe(2);
    expect(mouse?.countryOfOrigin).toBe("CN");
    expect(mouse?.documentHtsCode).toBe("8471.60.9050");
    const adapter = table.lines.find((line) =>
      /ac adapter/i.test(line.description ?? ""),
    );
    expect(adapter?.quantity).toBe(571);
    expect(adapter?.documentHtsCode).toBe("9019.10.2035");
    // Totals rows must not become products.
    expect(
      table.lines.some((line) => /8,795/.test(line.description ?? "")),
    ).toBe(false);
  });

  it("extractPackingListFromPdfText returns named lines for TD Synnex PDF text", () => {
    const parsed = extractPackingListFromPdfText(SAMPLE);
    expect(parsed.packingList.lines.length).toBeGreaterThanOrEqual(5);
    expect(parsed.packingList.lines[0]?.description).toMatch(/mouse/i);
    expect(parsed.packingList.lines[0]?.quantity).toBe(2);
    expect(parsed.packingList.lines[0]?.documentHtsCode).toBe("8471.60.9050");
  });

  it("parses the live downloaded TD Synnex PDF text when present", () => {
    const path = "/tmp/tdsynnex.txt";
    if (!fs.existsSync(path)) return;
    const text = fs.readFileSync(path, "utf8");
    const table = recognizeProductTable({ text, mode: "packing_list" });
    expect(table.lines.length).toBeGreaterThanOrEqual(30);
    expect(
      table.lines.every((line) => Boolean(line.description?.match(/[A-Za-z]/))),
    ).toBe(true);
    expect(
      table.lines.every(
        (line) =>
          !line.countryOfOrigin ||
          !/^\d/.test(line.countryOfOrigin),
      ),
    ).toBe(true);
  });
});
