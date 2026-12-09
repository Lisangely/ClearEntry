import fs from "node:fs";
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { extractPackingListFromWorkbook } from "./xlsx-packing-list";
import {
  findPackingHeaderRow,
  mapPackingHeaderIndexes,
} from "./tabular-packing-list";

const samplePath =
  "C:/Users/lisan/Downloads/1st Batch_TDSynnex_Oct,26_EXPORT_COPY_SENT.xlsx";

describe("TD Synnex-style packing list extraction", () => {
  it("maps RCVD QTY / Product / COO / Tariff Code headers", () => {
    const indexes = mapPackingHeaderIndexes([
      "RCVD. QTY.",
      "Product",
      "Ext.Bid US$$",
      "COO",
      "Tariff Code",
    ]);
    expect(indexes.quantity).toBe(0);
    expect(indexes.description).toBe(1);
    expect(indexes.countryOfOrigin).toBe(3);
    // Tariff Code is advisory document HTS — never treated as product SKU.
    expect(indexes.documentHtsCode).toBe(4);
    expect(indexes.sku).toBeUndefined();
  });

  it("finds header below a title row", () => {
    const rows = [
      ["TD 1ST BATCH OCT,26"],
      ["RCVD. QTY.", "Product", "Ext.Bid US$$", "COO", "Tariff Code"],
      ["2", "MOUSE", "$72.00", "CN", "8471.60.9050"],
    ];
    const found = findPackingHeaderRow(rows);
    expect(found?.index).toBe(1);
    expect(found?.indexes.quantity).toBe(0);
    expect(found?.indexes.description).toBe(1);
    expect(found?.indexes.documentHtsCode).toBe(4);
  });

  it("extracts lines from the live TD Synnex workbook when present", () => {
    if (!fs.existsSync(samplePath)) return;
    const parsed = extractPackingListFromWorkbook(fs.readFileSync(samplePath));
    expect(
      parsed.errors.filter((error) => error.code === "unrecognized_headers"),
    ).toHaveLength(0);
    expect(parsed.packingList.lines.length).toBeGreaterThan(10);
    const mouse = parsed.packingList.lines.find((line) =>
      /mouse/i.test(line.description ?? ""),
    );
    expect(mouse?.quantity).toBe(2);
    expect(mouse?.countryOfOrigin).toMatch(/CN/i);
    expect(mouse?.documentHtsCode).toMatch(/^8471/);
    expect(mouse?.sku).toBeNull();
  });

  it("extracts from a synthetic titled packing sheet", () => {
    const rows = [
      ["TD 1ST BATCH OCT,26"],
      ["RCVD. QTY.", "Product", "Ext.Bid US$$", "COO", "Tariff Code"],
      ["2", "MOUSE", "$72.00", "CN", "8471.60.9050"],
      ["1", "KEYBOARD", "$48.00", "CN", "8471.60.2000"],
    ];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, "Sheet2");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const parsed = extractPackingListFromWorkbook(buffer);
    expect(parsed.packingList.lines).toHaveLength(2);
    expect(parsed.packingList.lines[0]?.description).toBe("MOUSE");
    expect(parsed.packingList.lines[0]?.quantity).toBe(2);
    expect(parsed.packingList.lines[0]?.documentHtsCode).toBe("8471.60.9050");
    expect(parsed.packingList.lines[0]?.sku).toBeNull();
    expect(parsed.packingList.shipmentReference).toMatch(/TD 1ST BATCH/i);
  });
});
