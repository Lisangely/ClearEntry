import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { extractPackingListFromWorkbook } from "./xlsx-packing-list";

describe("packing list HTS column mapping", () => {
  it("maps HTS/tariff columns to documentHtsCode, not SKU", () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ["HTS Code", "Description", "Qty", "COO"],
      ["4810.22.5044", "Paper", 1, "Germany"],
      ["8302.50.0000", "Monitor Arm", 2, "CN"],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "Packing");
    const buffer = XLSX.write(workbook, {
      type: "buffer",
      bookType: "xlsx",
    }) as Buffer;

    const parsed = extractPackingListFromWorkbook(buffer);
    expect(parsed.packingList.lines).toHaveLength(2);
    expect(parsed.packingList.lines[0]?.sku).toBeNull();
    expect(parsed.packingList.lines[0]?.description).toBe("Paper");
    expect(parsed.packingList.lines[0]?.documentHtsCode).toBe("4810.22.5044");
    expect(parsed.packingList.lines[0]?.quantity).toBe(1);
    expect(parsed.packingList.lines[0]?.countryOfOrigin).toBe("Germany");
    expect(parsed.packingList.lines[1]?.documentHtsCode).toBe("8302.50.0000");
    expect(parsed.packingList.lines[1]?.description).toBe("Monitor Arm");
  });
});
