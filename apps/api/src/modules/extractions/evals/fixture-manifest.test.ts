import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractInvoiceFromCsv } from "../parsers/csv-invoice";
import { extractPackingListFromCsv } from "../parsers/csv-packing-list";
import { extractInvoiceFromWorkbook } from "../parsers/xlsx-invoice";
import { extractPackingListFromWorkbook } from "../parsers/xlsx-packing-list";

const fixturesDir = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.join(fixturesDir, "fixtures", "MANIFEST.json");

type Manifest = {
  version: number;
  fixtures: Array<{
    id: string;
    path: string;
    golden?: string;
    ciRequired?: boolean;
    verified?: Record<string, unknown>;
  }>;
};

function resolveFixture(relativePath: string) {
  return path.resolve(fixturesDir, "fixtures", relativePath);
}

describe("document extraction fixture manifest", () => {
  it("lists CI-required fixtures that exist on disk", () => {
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(
      fs.readFileSync(manifestPath, "utf8"),
    ) as Manifest;
    expect(manifest.version).toBe(1);
    const required = manifest.fixtures.filter((entry) => entry.ciRequired);
    expect(required.length).toBeGreaterThanOrEqual(4);
    for (const entry of required) {
      const absolute = resolveFixture(entry.path);
      expect(fs.existsSync(absolute), `${entry.id} missing: ${absolute}`).toBe(
        true,
      );
      if (entry.golden) {
        const golden = resolveFixture(entry.golden);
        expect(fs.existsSync(golden), `${entry.id} golden missing`).toBe(true);
      }
    }
  });

  it("CSV commercial invoice fixture matches verified SKUs", () => {
    const buffer = fs.readFileSync(
      resolveFixture("../../fixtures/sample-commercial-invoice.csv"),
    );
    const parsed = extractInvoiceFromCsv(buffer);
    expect(parsed.errors).toEqual([]);
    expect(parsed.invoice.lines).toHaveLength(2);
    expect(parsed.invoice.lines.map((line) => line.sku)).toEqual([
      "LCD-24",
      "KB-101",
    ]);
    expect(parsed.invoice.lines[0]?.quantity).toBe(100);
    expect(parsed.invoice.lines[0]?.unitPrice).toBe(89.5);
    expect(parsed.invoice.lines[0]?.lineTotal).toBe(8950);
  });

  it("CSV packing list fixture matches verified SKUs", () => {
    const buffer = fs.readFileSync(
      resolveFixture("../../fixtures/sample-packing-list.csv"),
    );
    const parsed = extractPackingListFromCsv(buffer);
    expect(parsed.errors).toEqual([]);
    expect(parsed.packingList.lines).toHaveLength(2);
    expect(parsed.packingList.lines.map((line) => line.sku)).toEqual([
      "LCD-24",
      "KB-101",
    ]);
  });

  it("TD Synnex XLSX sample recovers invoice Ext.Bid and packing Ext.Bid", () => {
    const buffer = fs.readFileSync(
      resolveFixture("../../fixtures/tdsynnex-3rd-batch-export-sample.xlsx"),
    );
    const invoice = extractInvoiceFromWorkbook(buffer);
    const packing = extractPackingListFromWorkbook(buffer);
    expect(
      invoice.errors.filter((error) => error.code === "no_lines"),
    ).toHaveLength(0);
    expect(invoice.invoice.lines.length).toBeGreaterThanOrEqual(5);
    expect(packing.packingList.lines.length).toBeGreaterThanOrEqual(5);

    const invPhone = invoice.invoice.lines.find((line) =>
      /conference phone/i.test(line.description ?? ""),
    );
    const packPhone = packing.packingList.lines.find((line) =>
      /conference phone/i.test(line.description ?? ""),
    );
    expect(invPhone?.quantity).toBe(3);
    expect(invPhone?.lineTotal).toBe(60);
    expect(invPhone?.unitPrice).toBe(20);
    expect(invPhone?.sku).toBeNull();
    expect(packPhone?.quantity).toBe(3);
    expect(packPhone?.lineTotal).toBe(60);
    expect(packPhone?.unitPrice).toBe(20);
    expect(packPhone?.sku).toBeNull();
  });

  it("liquidation golden declares 27 manually verified rows", () => {
    const golden = JSON.parse(
      fs.readFileSync(resolveFixture("liquidation/golden.json"), "utf8"),
    ) as {
      expectedRowCount: number;
      expectedFeb: number;
      expectedMar: number;
      rows: unknown[];
    };
    expect(golden.expectedRowCount).toBe(27);
    expect(golden.expectedFeb).toBe(13);
    expect(golden.expectedMar).toBe(14);
    expect(golden.rows).toHaveLength(27);
    expect(
      fs.existsSync(
        resolveFixture("liquidation/Liquidation_Feb25_Mar26_Export_Copy_Sent.pdf"),
      ),
    ).toBe(true);
  });
});
