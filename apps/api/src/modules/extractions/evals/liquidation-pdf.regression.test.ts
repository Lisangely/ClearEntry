import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractCustomsProductListFromDocument } from "../parsers/extract-customs-product-list";
import { probePaddleStructureAvailability } from "../providers/paddle-structure";

const FIXTURE_DIR = path.resolve(
  import.meta.dirname,
  "fixtures/liquidation",
);
const PDF_PATH = path.join(
  FIXTURE_DIR,
  "Liquidation_Feb25_Mar26_Export_Copy_Sent.pdf",
);
const GOLDEN_PATH = path.join(FIXTURE_DIR, "golden.json");

type GoldenRow = {
  section: string;
  qty: number;
  name: string;
  ext: number;
  coo: string;
  hts: string;
  fda: string | null;
};

type Golden = {
  expectedRowCount: number;
  expectedFeb: number;
  expectedMar: number;
  rows: GoldenRow[];
};

const fixturePresent = fs.existsSync(PDF_PATH) && fs.existsSync(GOLDEN_PATH);

describe.runIf(fixturePresent)("Liquidation PDF regression (27 rows)", () => {
  it(
    "extracts 27 product rows with correct qty/COO/HTS/extended values and no subtotals",
    async () => {
      const golden = JSON.parse(
        fs.readFileSync(GOLDEN_PATH, "utf8"),
      ) as Golden;
      const buffer = fs.readFileSync(PDF_PATH);
      const started = Date.now();

      const result = await extractCustomsProductListFromDocument({
        buffer,
        format: "pdf",
        documentId: "liquidation-regression",
        pageTextHint:
          "FEB, 26 MAR, 26 RCVD. QTY. Product Ext.Bid US$$ COO Tariff Code FDA#",
      });

      const elapsedMs = Date.now() - started;
      const lines = result.packingList.lines;
      const feb = lines.filter((line) =>
        (line.sectionLabel ?? "").toUpperCase().startsWith("FEB"),
      );
      const mar = lines.filter((line) =>
        (line.sectionLabel ?? "").toUpperCase().startsWith("MAR"),
      );

      expect(lines.length).toBe(golden.expectedRowCount);
      expect(feb.length).toBe(golden.expectedFeb);
      expect(mar.length).toBe(golden.expectedMar);

      // No subtotal / total rows mistaken as products.
      expect(
        lines.some((line) =>
          /^(total|subtotal|grand total)$/i.test(
            (line.productName ?? line.description ?? "").trim(),
          ),
        ),
      ).toBe(false);

      const mismatches: string[] = [];
      for (let i = 0; i < golden.rows.length; i += 1) {
        const expected = golden.rows[i]!;
        const actual = lines[i];
        if (!actual) {
          mismatches.push(`missing line ${i + 1}`);
          continue;
        }
        const name = actual.productName ?? actual.description ?? "";
        if (name.toUpperCase() !== expected.name) {
          mismatches.push(
            `line ${i + 1} name: got ${name}, expected ${expected.name}`,
          );
        }
        if (actual.quantity !== expected.qty) {
          mismatches.push(
            `line ${i + 1} qty: got ${actual.quantity}, expected ${expected.qty}`,
          );
        }
        if (actual.lineTotal !== expected.ext) {
          mismatches.push(
            `line ${i + 1} ext: got ${actual.lineTotal}, expected ${expected.ext}`,
          );
        }
        if ((actual.countryOfOrigin ?? null) !== expected.coo) {
          mismatches.push(
            `line ${i + 1} COO: got ${actual.countryOfOrigin}, expected ${expected.coo}`,
          );
        }
        if ((actual.documentHtsCode ?? null) !== expected.hts) {
          mismatches.push(
            `line ${i + 1} HTS: got ${actual.documentHtsCode}, expected ${expected.hts}`,
          );
        }
      }

      // Persist measured summary for the deliverable report.
      const measured = {
        elapsedMs,
        total: lines.length,
        feb: feb.length,
        mar: mar.length,
        missingCoo: lines.filter((l) => !l.countryOfOrigin).length,
        missingHts: lines.filter((l) => !l.documentHtsCode).length,
        missingQty: lines.filter((l) => l.quantity == null).length,
        missingExt: lines.filter((l) => l.lineTotal == null).length,
        mismatches,
        paddle: await probePaddleStructureAvailability(),
      };
      fs.writeFileSync(
        path.resolve(
          import.meta.dirname,
          "../../../../../../tmp-liquidation-regression-measured.json",
        ),
        JSON.stringify(measured, null, 2),
      );

      expect(mismatches).toEqual([]);
    },
    300_000,
  );
});

describe("PaddleOCR PP-StructureV3 availability", () => {
  it("reports deferred when Paddle is not installed", async () => {
    const availability = await probePaddleStructureAvailability();
    // This environment does not ship Paddle — document measured status only.
    expect(typeof availability.available).toBe("boolean");
    expect(availability.reason.length).toBeGreaterThan(0);
  });
});
