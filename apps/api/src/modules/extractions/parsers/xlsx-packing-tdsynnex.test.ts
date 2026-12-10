import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
  it("maps RCVD QTY / Product / Ext.Bid / COO / Tariff Code headers", () => {
    const indexes = mapPackingHeaderIndexes([
      "RCVD. QTY.",
      "Product",
      "Ext.Bid US$$",
      "COO",
      "Tariff Code",
    ]);
    expect(indexes.quantity).toBe(0);
    expect(indexes.description).toBe(1);
    expect(indexes.lineTotal).toBe(2);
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
      ["", "", "120.00", "", ""],
    ];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, "Sheet2");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const parsed = extractPackingListFromWorkbook(buffer);
    expect(parsed.packingList.lines).toHaveLength(2);
    expect(parsed.packingList.lines[0]?.description).toBe("MOUSE");
    expect(parsed.packingList.lines[0]?.quantity).toBe(2);
    expect(parsed.packingList.lines[0]?.lineTotal).toBe(72);
    expect(parsed.packingList.lines[0]?.unitPrice).toBe(36);
    expect(parsed.packingList.lines[0]?.documentHtsCode).toBe("8471.60.9050");
    expect(parsed.packingList.lines[0]?.sku).toBeNull();
    expect(parsed.packingList.shipmentReference).toMatch(/TD 1ST BATCH/i);
  });

  it("extracts Ext.Bid from the committed TD Synnex sample when present", () => {
    const fixturePath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "../fixtures/tdsynnex-3rd-batch-export-sample.xlsx",
    );
    if (!fs.existsSync(fixturePath)) return;
    const parsed = extractPackingListFromWorkbook(fs.readFileSync(fixturePath));
    expect(parsed.packingList.lines.length).toBeGreaterThanOrEqual(5);
    const phone = parsed.packingList.lines.find((line) =>
      /conference phone/i.test(line.description ?? ""),
    );
    expect(phone?.quantity).toBe(3);
    expect(phone?.lineTotal).toBe(60);
    expect(phone?.unitPrice).toBe(20);
    expect(phone?.countryOfOrigin).toMatch(/CN/i);
    expect(phone?.documentHtsCode).toMatch(/^8517/);
    expect(
      parsed.packingList.lines.every((line) => line.lineTotal != null),
    ).toBe(true);
  });
});
